import { useMemo } from "react";
import { external, type EventType } from "../../core/sources";
import type { Hook } from "../../core/webhooks";
import { useTrackers } from "../data/queries";
import type { Status } from "../shared/status-badge";
import { healthState, useHealth, type Webhook } from "../webhooks/health";
import type { IntegrationId } from "./registry";

export const states = {
  connected: { label: "Connected", icon: "CircleCheck", tone: "ready", action: "Manage" },
  available: { label: "Available", icon: "Plus", tone: "unknown", action: "Set up" },
  attention: { label: "Needs attention", icon: "AlertTriangle", tone: "attention", action: "Review" },
  disabled: { label: "Disabled", icon: "Pause", tone: "unknown", action: "Enable" },
  checking: { label: "Checking…", icon: "Clock", tone: "unknown", action: "View" },
  unscoped: { label: "Choose a project", icon: "CircleQuestion", tone: "unknown", action: "View" },
} as const satisfies Record<string, Status & { action: string }>;
export type ConnectionState = keyof typeof states;

// Index each grant once. A GitHub repository can grant two events but counts as one resource.
function projectAccess(hooks: readonly Hook[], projectId: string) {
  const providers = new Map<Webhook, { hooks: Hook[]; resources: Set<string> }>();
  const events = new Map<EventType, Set<Hook>>();
  for (const hook of hooks) {
    const { provider, scopes } = hook.settings;
    const local = scopes.filter((scope) => scope.projectId === projectId);
    if (!local.length) continue;
    let group = providers.get(provider);
    if (!group) {
      group = { hooks: [], resources: new Set<string>() };
      providers.set(provider, group);
    }
    group.hooks.push(hook);

    for (const scope of local) {
      group.resources.add(JSON.stringify(scope.config));
      const granted = events.get(scope.type) ?? new Set<Hook>();
      granted.add(hook);
      events.set(scope.type, granted);
    }
  }
  return { providers, events };
}

function connectionState(hooks: readonly Hook[]): ConnectionState {
  if (!hooks.length) return "available";
  const active = hooks.filter((h) => h.enabled);
  if (!active.length) return "disabled";
  return active.some((h) => {
    const { kind } = healthState(h.health);
    return kind === "secret" || kind === "failing";
  })
    ? "attention"
    : "connected";
}

export function useAccess(projectId: string, { webhooks = true, tasks = true } = {}) {
  const health = useHealth(webhooks && Boolean(projectId));
  const trackers = useTrackers(projectId, tasks);
  const { providers, events } = useMemo(() => projectAccess(health.data ?? [], projectId), [health.data, projectId]);
  function status(id: IntegrationId, type?: EventType): ConnectionState {
    if (!projectId) return "unscoped";
    const query = id === "tasks" ? trackers : health;
    if (query.error) return "attention";
    if (!query.data) return "checking";
    if (id === "tasks") return trackers.data?.length ? "connected" : "available";
    return connectionState(type ? [...(events.get(type) ?? [])] : (providers.get(id)?.hooks ?? []));
  }
  function granted(type: EventType) {
    if (type === "bb.task.changed") return !trackers.error && Boolean(trackers.data?.length);
    return external(type) && !health.error && [...(events.get(type) ?? [])].some((h) => h.enabled);
  }
  return { projectId, health, trackers, providers, status, granted };
}
export type Access = ReturnType<typeof useAccess>;
