import type { BbPluginApi } from "@get-bb/plugin-sdk";

// The SDK test composer renders its destination in the slot's configured scope.
export const embeddedComposer = {
  scope: { kind: "threads", threadIds: [], projectId: null, environmentId: null },
} as const;

/** The BB project most tests run in. */
export const projectId = "proj_demo";
export const projects = [project(projectId, "Demo"), project("proj_other", "Other")];

function project(id: string, name: string): Awaited<ReturnType<BbPluginApi["sdk"]["projects"]["get"]>> {
  return { id, name, kind: "standard", gitRemoteUrl: null, sources: [], createdAt: 0, updatedAt: 0 };
}

export const recipient = "fixture-dashboard";
export const installed = {
  id: recipient,
  name: "Fixture Dashboard",
  version: "1.0.0",
  enabled: true,
  status: "running",
  app: { bundle: null, hasApp: false },
  cliCommand: null,
  description: null,
  handlerStats: { count: 0, errorCount: 0, totalMs: 0, maxMs: 0 },
  hasSettings: false,
  icon: null,
  iconUrl: null,
  icons: {},
  logoDarkUrl: null,
  logoUrl: null,
  isOrphanedBuiltin: false,
  provenance: "direct",
  rootDir: "/fixture",
  source: "path:/fixture",
  offeredBy: null,
  publisherLabel: null,
  sourceNotice: null,
  sourceDisplay: "Fixture",
  statusDetail: null,
  updateState: {},
  capabilities: [],
  collections: [],
  providerIds: [],
  schedules: [],
  screenshots: [],
  services: [],
} satisfies Awaited<ReturnType<BbPluginApi["sdk"]["plugins"]["list"]>>["plugins"][number];

/** Every plugin ID the reader tests grant access to. */
export const installedPlugins = [recipient, "dashboard", "first-reader", "second-reader", "fixture-recovery"].map(
  (id) => ({ ...installed, id }),
);

export const threadOutputs = {
  type: "bb.thread.created",
  thread: { id: "thr_demo", providerId: "codex", scope: "root" },
  trigger: { name: "watch-codex", id: "trg_demo", revision: 1 },
  event: { id: "evt_sample", occurredAt: "2026-12-12T10:00:00Z" },
  formatted: { date: "Dec 12, 2026", time: "10:00 UTC" },
} as const;

export const preset = {
  id: "preset_fast",
  name: "Fast fix",
  providerId: "codex",
  modelId: "gpt-5",
  reasoningLevel: "medium",
  serviceTier: null,
  permissionMode: "accept-edits",
  environmentKind: "new-worktree",
  fingerprint: "a".repeat(64),
} as const;
