import type { PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent } from "@testing-library/react";
import { vi } from "vite-plus/test";
import app from "../src/app";
import type { Trigger } from "../src/core/model";
import type { Hook } from "../src/core/webhooks";
import { managementContract } from "../src/management-contract";
import { queries } from "../src/ui/data/queries";
import { embeddedComposer, installed, projectId, projects, recipient } from "./fixtures";
import { hookFixtures } from "./webhook-fixture";
import { managementHandlers, type ManagementHandlers as Handlers } from "./rpc";

/** Shared setup for tests that render the whole Foundry panel or its settings section. */
const {
  navPanels: [panel],
  settingsSections: [settingsSection],
} = await loadPluginApp(app);
if (!panel?.headerContent || !settingsSection) throw new Error("Missing Foundry slots");
const navPanel = panel;
export { navPanel as panel };
export const Header = panel.headerContent;
export const Panel = panel.component;
export const settings = settingsSection;
export { projectId };
export const trigger: Extract<Trigger, { type: "bb.thread.created" }> = {
  id: "trg_demo",
  projectId,
  revision: 1,
  enabled: true,
  name: "watch-codex",
  type: "bb.thread.created",
  config: { providerId: "codex" },
};
export const detail = { template: null, nextRuns: null, canDiscard: false, paused: false };
export const access = {
  subscriptionId: "sub_fixture",
  projectId,
  triggerId: trigger.id,
  revision: 1,
  pluginId: recipient,
  lastReadAt: null,
  state: "active",
} as const;
export const summary = { ...trigger, lastFiredAt: null, activeSubscriptions: 0 };
export const sdk = {
  projects: { list: () => Promise.resolve(projects) },
  plugins: { list: () => Promise.resolve({ plugins: [installed] }) },
};
export const disconnected = { configured: false, lastVerifiedAt: null, lastErrorAt: null };
export const defaultRpc = managementHandlers({
  "library.list": () => [],
  "workers.overview": () => ({ projects: [], recent: [] }),
  "manage.status": () => ({ paused: false }),
  "feed.pending": () => ({ pending: 0 }),
  "discovery.get": () => ({ githubRepository: null }),
  "webhooks.list": () => hookFixtures({ github: disconnected, sentry: disconnected }),
  "resources.list": () => ({ items: [] }),
  "tasks.projects": () => [],
});
export const empty = { items: [], nextCursor: null };
export const path = `${projectId}/${trigger.id}`;

export function resetPanel() {
  cleanup();
  queries.clear();
  vi.restoreAllMocks();
}

export function pick(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
  fireEvent.keyDown(field, { key: "Enter" });
}

/** Renders the panel at a route. Methods without an override fail the test when called. */
export function projectPage(subPath: string, rpc: Partial<Handlers>, projectId?: string) {
  return renderSlot<PluginNavPanelProps, typeof managementContract>(
    { component: Panel },
    { subPath },
    {
      composer: embeddedComposer,
      experimental_rpcContract: managementContract,
      rpc: { ...defaultRpc, ...rpc },
      sdk,
      context: { projectId: projectId ?? null },
    },
  );
}

/** Two custom webhooks for the `deploy` event. Only the first maps a status field. */
export function deployHooks(): Hook[] {
  return hookFixtures({ github: disconnected, sentry: disconnected }).map((hook, index) => ({
    ...hook,
    settings: {
      provider: "custom" as const,
      label: "Deploy " + index,
      custom: { auth: "standard" as const, eventName: "type", ...(index === 0 && { status: "data.status" }) },
      scopes: [{ type: "custom.webhook" as const, projectId, config: { eventName: "deploy" } }],
    },
  }));
}
