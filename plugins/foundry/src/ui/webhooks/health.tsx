import { useRpc } from "@get-bb/plugin-sdk/app";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { managementContract } from "../../management-contract";
import type { Hook, ProviderHealth } from "../../core/webhooks";
import { Time } from "../shared/time";
import { healthKey, queries } from "../data/queries";
import { StatusBadge, type Status } from "../shared/status-badge";

export type Webhook = Hook["settings"]["provider"];

/** Delivery status in priority order: a missing secret, then a failure newer than the last success, then the last verified delivery. */
export type HealthState =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "stale"; verifiedAt: string | null }
  | { kind: "secret" }
  | { kind: "failing"; at: string }
  | { kind: "verified"; at: string }
  | { kind: "waiting" };

const stamp = (value: string | null) => {
  if (value === null) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
};

export function healthState(value: ProviderHealth | undefined, failed = false): HealthState {
  if (!value) return failed ? { kind: "unavailable" } : { kind: "loading" };
  if (failed) return { kind: "stale", verifiedAt: value.lastVerifiedAt };
  if (!value.configured) return { kind: "secret" };
  const error = stamp(value.lastErrorAt);
  const verified = stamp(value.lastVerifiedAt);
  if (value.lastErrorAt !== null && error !== null && (verified === null || error >= verified))
    return { kind: "failing", at: value.lastErrorAt };
  if (value.lastVerifiedAt !== null && verified !== null) return { kind: "verified", at: value.lastVerifiedAt };
  return { kind: "waiting" };
}

/** Webhook delivery health. Fetches on entry, window focus, realtime changes and explicit checks; it never polls. */
export function useHealth(enabled = true) {
  const rpc = useRpc<typeof managementContract>();
  return useQuery(
    {
      enabled,
      queryKey: healthKey,
      queryFn: () => rpc.call("webhooks.list", {}),
      refetchOnReconnect: false,
    },
    queries,
  );
}

const badges: Record<HealthState["kind"], Omit<Status, "label">> = {
  loading: { tone: "unknown", icon: "CircleQuestion" },
  stale: { tone: "unknown", icon: "Clock" },
  unavailable: { tone: "unknown", icon: "CircleQuestion" },
  secret: { tone: "attention", icon: "AlertCircle" },
  failing: { tone: "attention", icon: "AlertTriangle" },
  verified: { tone: "ready", icon: "CircleCheck" },
  waiting: { tone: "unknown", icon: "Clock" },
};

function healthLabel(state: HealthState): ReactNode {
  switch (state.kind) {
    case "loading":
      return "Checking…";
    case "unavailable":
      return "Status unavailable";
    case "stale":
      return (
        <>
          Status out of date
          {state.verifiedAt && (
            <span>
              Last verified <Time value={state.verifiedAt} />
            </span>
          )}
        </>
      );
    case "secret":
      return "Secret needed";
    case "failing":
      return (
        <>
          Delivery failed <Time value={state.at} />
        </>
      );
    case "verified":
      return (
        <>
          Verified <Time value={state.at} />
        </>
      );
    case "waiting":
      return "Awaiting first event";
  }
}

export function HealthBadge({ state }: { state: HealthState }) {
  return (
    <StatusBadge
      {...badges[state.kind]}
      label={healthLabel(state)}
      data-health={state.kind}
      role={state.kind === "loading" ? "status" : undefined}
    />
  );
}

export function webhookLabel(hook: Hook) {
  return `${hook.settings.label} (${hook.enabled ? "enabled" : "disabled"})`;
}

/** A compact, single inline delivery status for one webhook source. */
function statusFor(hooks: Hook[] | undefined, provider: Webhook, id?: string) {
  if (!hooks) return;
  const active = hooks.filter((h) => h.settings.provider === provider && (id ? h.id === id : h.enabled));
  return (
    active.sort((a, b) => (b.health.lastVerifiedAt ?? "").localeCompare(a.health.lastVerifiedAt ?? ""))[0]?.health ?? {
      configured: false,
      lastVerifiedAt: null,
      lastErrorAt: null,
    }
  );
}
export function ConnectionHealth({ webhook, id }: { webhook: Webhook; id?: string | undefined }) {
  const health = useHealth();
  const selected = id && health.data?.find((h) => h.id === id);
  return (
    <>
      {selected && <span>{webhookLabel(selected)}</span>}
      <HealthBadge state={healthState(statusFor(health.data, webhook, id), Boolean(health.error))} />
    </>
  );
}
