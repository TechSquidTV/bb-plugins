import { connect, githubScope, signGithub, signHmac, signSentry } from "./webhook-fixture";
import { expect, it, vi, onTestFinished } from "vite-plus/test";
import { readerMethods } from "../src/contract";
import { startHost } from "./host";
import { projectId, recipient } from "./fixtures";

const thread = "bb.thread.created" as const;

function setup() {
  const host = startHost();
  return { ...host, host, call: host.manage };
}

it("validates client management separately from readers and isolates projects and paging scopes", async () => {
  const { host, call } = setup();
  await expect(
    host.harness.behavior.callRpc(
      "manage.pause",
      { paused: true },
      {
        experimental_caller: { kind: "plugin", pluginId: recipient },
      },
    ),
  ).rejects.toMatchObject({ code: "forbidden", message: "client_caller_required" });
  await expect(host.harness.behavior.callRpc("manage.status", { projectId })).rejects.toMatchObject({
    code: "invalid_input",
  });
  for (const [method, input] of [
    [readerMethods.describe, { projectId }],
    [readerMethods.subscriptions, { projectId }],
    [readerMethods.read, { subscriptionId: "sub_1", cursor: "cur_1" }],
  ] as const) {
    await expect(host.harness.behavior.callRpc(method, input)).rejects.toMatchObject({ code: "forbidden" });
  }
  const scope = { projectId, search: "", status: "all", limit: 1 } as const;
  await expect(call("manage.list", scope)).resolves.toEqual({
    items: [],
    nextCursor: null,
    projectEmpty: true,
    paused: false,
  });
  await expect(call("manage.list", { ...scope, projectId: "missing" })).rejects.toMatchObject({
    message: "project_not_found",
  });
  const zulu = await call("manage.create", { projectId, name: "zulu", type: thread, config: {} });
  const alpha = await call("manage.create", {
    projectId,
    name: "alpha",
    type: thread,
    config: { providerId: "codex" },
  });
  await expect(
    call("manage.create", { projectId, name: "alpha", type: thread, config: { providerId: "codex" } }),
  ).rejects.toMatchObject({ code: "conflict", message: "trigger_name_conflict" });
  await expect(
    call("manage.create", { projectId, name: "alpha", type: thread, config: { providerId: "PRIVATE_VALUE" } }),
  ).rejects.toMatchObject({
    code: "conflict",
    message: "trigger_name_conflict",
    issues: [{ path: ["config", "providerId"], message: "Differs from the existing trigger." }],
  });
  const conflict: unknown = await call("manage.create", {
    projectId,
    name: "alpha",
    type: thread,
    config: { providerId: "PRIVATE_VALUE" },
  }).catch((error: unknown) => error);
  expect(JSON.stringify(conflict)).not.toContain("PRIVATE_VALUE");
  await expect(
    call("manage.create", { projectId, name: "bad", type: thread, config: { title: "x" } }),
  ).rejects.toMatchObject({
    code: "invalid",
    message: "invalid_config",
    issues: [expect.objectContaining({ path: ["config"] })],
  });
  const first = await call("manage.list", scope);
  expect(first.items).toEqual([{ ...alpha, activeSubscriptions: 0, lastFiredAt: null }]);
  if (!first.nextCursor) throw new Error("Expected a second page");
  await expect(call("manage.list", { ...scope, cursor: first.nextCursor })).resolves.toMatchObject({ items: [zulu] });
  await expect(call("manage.list", { ...scope, search: "ULU" })).resolves.toMatchObject({ items: [zulu] });
  await expect(call("manage.list", { ...scope, status: "enabled" })).resolves.toMatchObject({
    items: [],
    projectEmpty: false,
  });
  const foreign = { projectId: "proj_other", triggerId: alpha.id };
  await expect(
    call("manage.list", { ...scope, projectId: foreign.projectId, cursor: first.nextCursor }),
  ).rejects.toMatchObject({ message: "invalid_cursor" });
  await expect(call("manage.detail", foreign)).resolves.toBeNull();
  await expect(call("manage.activation", { ...foreign, enabled: true, revision: 1 })).rejects.toMatchObject({
    message: "trigger_not_found",
  });
});

it("previews drafts, records only real observations and preserves historical evidence across revisions and reload", async () => {
  const { host, call } = setup();
  const trigger = await call("manage.create", {
    projectId,
    name: "watch",
    type: thread,
    config: { providerId: "codex" },
  });
  const scope = { projectId, triggerId: trigger.id };
  const revision = { ...scope, revision: 1 };
  const activity = { ...scope, view: "decisions", limit: 1 } as const;
  await expect(call("manage.test", revision)).resolves.toMatchObject({
    revision: 1,
    matched: true,
    wouldFire: false,
    reason: "disabled",
    affectedSubscriptions: [],
  });
  await expect(call("manage.activity", activity)).resolves.toEqual({ items: [], nextCursor: null });
  await call("manage.activation", { ...revision, enabled: true });
  await host.emit("thr_fired");
  await host.emit("thr_fired");
  await host.emit("thr_skipped", "other");
  expect(await call("feed.list", { projectId, outcome: "recorded", limit: 1 })).toMatchObject({
    attention: 0,
    pending: 0,
    items: [{ item: { subject: "thr_fired" } }],
    nextCursor: null,
  });
  const current = await call("manage.activity", activity);
  expect(current.items).toMatchObject([{ subject: "thr_skipped", reason: "mismatch", revision: 1 }]);
  const firings = await call("manage.activity", { ...activity, view: "firings" });
  const fired = firings.items[0];
  if (!fired || !current.nextCursor) throw new Error("Expected firing and pagination");
  await expect(call("manage.activity", { ...activity, cursor: current.nextCursor })).resolves.toMatchObject({
    items: [fired],
  });
  await expect(call("manage.list", { projectId, search: "", status: "all", limit: 2 })).resolves.toMatchObject({
    items: [{ lastFiredAt: fired.occurredAt, activeSubscriptions: 0 }],
  });
  await expect(call("manage.edit", { ...revision, config: { providerId: "" }, seenGrants: [] })).resolves.toMatchObject(
    {
      revision: 2,
      enabled: false,
      config: {},
    },
  );
  await expect(call("manage.activation", { ...revision, enabled: true })).rejects.toMatchObject({
    message: "revision_conflict",
  });
  await expect(call("manage.discard", { ...scope, revision: 2 })).rejects.toMatchObject({ message: "trigger_in_use" });
  await host.reload();
  const evidence = await call("manage.inspect", { ...scope, eventId: fired.eventId });
  expect(evidence).toMatchObject({ revision: 1, duplicateCount: 1, event: { subject: "thr_fired", type: thread } });
  expect(evidence.compared).toContainEqual({ field: "providerId", expected: "codex", actual: "codex" });
  expect(evidence.firingId).toMatch(/^fire_/);
  await expect(call("manage.inspect", { ...scope, eventId: "evt_expired" })).rejects.toMatchObject({
    message: "event_not_found",
  });
  await expect(call("manage.test", { ...scope, revision: 2, eventId: fired.eventId })).resolves.toMatchObject({
    matched: true,
    wouldFire: false,
  });
});

it("starts installed grants at the tail, suspends them on pause and edit, and revokes reader access", async () => {
  const { host, call } = setup();
  const trigger = await call("manage.create", { projectId, name: "reader", type: thread, config: {} });
  const scope = { projectId, triggerId: trigger.id };
  const versioned = { ...scope, revision: 1 };
  await call("manage.activation", { ...versioned, enabled: true });
  await host.emit("thr_before");
  await expect(call("manage.previewGrant", { ...versioned, pluginId: "absent" })).rejects.toMatchObject({
    message: "recipient_not_installed",
  });
  const preview = await call("manage.previewGrant", { ...versioned, pluginId: recipient });
  expect(preview.startingPosition).toBe("tail");
  expect(preview.fields).toContain("event.data.providerId");
  await expect(call("manage.detail", scope)).resolves.toMatchObject({ subscriptions: [] });
  const beforeGrant = host.harness.inspection.realtimeSignals.length;
  const grant = await call("manage.grant", { ...versioned, pluginId: recipient });
  expect(host.harness.inspection.realtimeSignals.slice(beforeGrant)).toEqual([{ channel: "changed", payload: null }]);
  expect(grant).not.toHaveProperty("initialCursor");
  expect(grant).not.toHaveProperty("cursorKey");
  await expect(
    call("manage.edit", { ...versioned, config: { providerId: "codex" }, seenGrants: [] }),
  ).rejects.toMatchObject({ message: "grants_changed" });
  const consumer = host.consumer(recipient);
  const {
    subscriptions: [subscription],
  } = await consumer.subscriptions({ projectId });
  if (!subscription) throw new Error("Expected a reader grant");
  const read = { subscriptionId: subscription.subscriptionId, cursor: subscription.initialCursor, limit: 10 };
  await expect(consumer.read(read)).resolves.toMatchObject({ firings: [] });
  await call("manage.pause", { paused: true });
  await host.emit("thr_paused");
  await expect(consumer.read(read)).rejects.toMatchObject({
    status: 409,
    body: { error: { message: "subscription_suspended" } },
  });
  await expect(call("manage.test", versioned)).resolves.toMatchObject({
    matched: true,
    wouldFire: false,
    reason: "paused",
  });
  await expect(call("manage.detail", scope)).resolves.toMatchObject({
    paused: true,
    subscriptions: [{ state: "suspended" }],
  });
  await call("manage.pause", { paused: false });
  await host.emit("thr_after");
  await expect(consumer.read(read)).resolves.toMatchObject({ firings: [{ event: { subject: "thr_after" } }] });
  expect((await call("manage.detail", scope))?.subscriptions[0]?.lastReadAt).toMatch(/^\d{4}-/);
  await call("manage.edit", { ...versioned, config: { providerId: "codex" }, seenGrants: [grant.subscriptionId] });
  await expect(call("manage.detail", scope)).resolves.toMatchObject({
    subscriptions: [{ revision: 1, state: "suspended" }],
  });
  const beforeRevoke = host.harness.inspection.realtimeSignals.length;
  await call("manage.revoke", { ...scope, subscriptionId: grant.subscriptionId });
  expect(host.harness.inspection.realtimeSignals.slice(beforeRevoke)).toEqual([{ channel: "changed", payload: null }]);
  await expect(consumer.read(read)).rejects.toMatchObject({ code: "forbidden" });
});

it("only discards eligible unused drafts and rejects a stale discard after concurrent edits", async () => {
  const { call } = setup();
  const trigger = await call("manage.create", { projectId, name: "unused", type: thread, config: {} });
  const scope = { projectId, triggerId: trigger.id };
  await expect(call("manage.detail", scope)).resolves.toMatchObject({ canDiscard: true });
  await call("manage.edit", { ...scope, revision: 1, config: { providerId: "codex" }, seenGrants: [] });
  await expect(call("manage.discard", { ...scope, revision: 1 })).rejects.toMatchObject({
    message: "revision_conflict",
  });
  await call("manage.discard", { ...scope, revision: 2 });
  await expect(call("manage.detail", scope)).resolves.toBeNull();
});

it("pages across projects in directory order with scoped counts and complete search", async () => {
  const { call, host } = setup();
  const scope = { projectId: null, limit: 1, search: "", status: "all" } as const;
  await expect(
    host.harness.behavior.callRpc("manage.list", scope, {
      experimental_caller: { kind: "plugin", pluginId: recipient },
    }),
  ).rejects.toMatchObject({ code: "forbidden" });
  expect((await call("manage.list", scope)).projectEmpty).toBe(true);
  const any = { type: thread, config: {} } as const;
  const other = await call("manage.create", { projectId: "proj_other", name: "watch", ...any });
  const local = await call("manage.create", { projectId, name: "watch", ...any });
  const extra = await call("manage.create", { projectId: "proj_other", name: "zzz", ...any });
  const version = { projectId: other.projectId, triggerId: other.id, revision: 1 };
  await call("manage.activation", { ...version, enabled: true });
  await call("manage.grant", { ...version, pluginId: recipient });
  await host.emit("thr_other", "codex", other.projectId);
  const first = await call("manage.list", scope);
  expect(first.items).toMatchObject([{ id: local.id, activeSubscriptions: 0, lastFiredAt: null }]);
  if (!first.nextCursor) throw new Error("Missing next page");
  const second = await call("manage.list", { ...scope, cursor: first.nextCursor });
  expect(second.items).toMatchObject([{ id: other.id, activeSubscriptions: 1 }]);
  expect(second.items[0]?.lastFiredAt).toBeTypeOf("string");
  if (!second.nextCursor) throw new Error("Missing last page");
  expect(await call("manage.list", { ...scope, cursor: second.nextCursor })).toMatchObject({
    items: [extra],
    nextCursor: null,
  });
  expect((await call("manage.list", { ...scope, search: "ZZZ" })).items).toMatchObject([extra]);
  expect((await call("manage.list", { ...scope, status: "enabled" })).items).toMatchObject([{ id: other.id }]);
  await expect(call("manage.list", { ...scope, projectId, cursor: first.nextCursor })).rejects.toMatchObject({
    message: "invalid_cursor",
  });
  await expect(
    host.harness.behavior.callRpc("manage.create", { projectId: null, name: "invalid", ...any }),
  ).rejects.toMatchObject({ code: "invalid_input" });
});

it("pins a supported template version at creation and never auto-updates existing triggers", async () => {
  const { call, host } = setup();
  const template = { id: "new-codex", version: 1 };
  const input = { projectId, name: "customized", type: thread, config: { providerId: "pi" }, template } as const;
  await expect(call("manage.create", { ...input, template: { ...template, version: 2 } })).rejects.toMatchObject({
    message: "template_changed",
  });
  await expect(
    call("manage.create", { ...input, template: { id: "sentry-created", version: 1 } }),
  ).rejects.toMatchObject({ message: "template_changed" });
  await expect(
    host.harness.behavior.callRpc("manage.create", { ...input, template: { ...template, run: "command" } }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  const trigger = await call("manage.create", input);
  const ref = { projectId, triggerId: trigger.id };
  expect(trigger).toMatchObject({ revision: 1, enabled: false, config: { providerId: "pi" } });
  expect(await call("manage.detail", ref)).toMatchObject({ template, subscriptions: [], canDiscard: true });
  await expect(
    host.harness.behavior.callRpc("manage.edit", {
      ...ref,
      revision: 1,
      config: {},
      seenGrants: [],
      template: { ...template, version: 2 },
    }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await host.reload();
  expect(await call("manage.detail", ref)).toMatchObject({ template, trigger, subscriptions: [] });
  await call("manage.discard", { ...ref, revision: 1 });
});

it("records only authenticated Sentry deliveries routed to the exact installation and project", async () => {
  const { host, call } = setup();
  const installationId = "b2ad44c3-f121-4e32-aad0-9691d1526b4f";
  const config = { installationId, sentryProjectId: "42", action: "created" };
  const webhookId = await connect(
    host,
    { type: "sentry.issue", projectId, config: { installationId, sentryProjectId: "42" } },
    "test-only-sentry-secret",
  );
  const input = {
    projectId,
    webhookId,
    name: "bugs",
    type: "sentry.issue",
    config,
    template: { id: "sentry-created", version: 1 },
  } as const;
  await expect(call("manage.create", { ...input, type: thread })).rejects.toMatchObject({
    message: "template_changed",
  });
  const draft = await call("manage.create", input);
  expect(draft).toMatchObject({ enabled: false, type: "sentry.issue", config });
  const ref = { projectId, triggerId: draft.id };
  const feed = { ...ref, view: "decisions", limit: 20 } as const;
  await call("manage.activation", { ...ref, revision: 1, enabled: true });
  const send = (action: string, project = "42", uuid = installationId) => {
    const body = JSON.stringify({
      action,
      installation: { uuid },
      data: { issue: { id: "12", title: "PRIVATE", project: { id: project } } },
    });
    return host.harness.behavior.fetchHttp("POST", "/webhook", {
      body,
      headers: {
        "x-foundry-webhook": webhookId,
        "content-type": "application/json",
        "sentry-hook-resource": "issue",
        "sentry-hook-signature": signSentry("test-only-sentry-secret", body),
      },
    });
  };
  await host.emit("thr_unrelated");
  await send("created", "43");
  await send("created", "42", "b2ad44c3-f121-4e32-aad0-9691d1526b4a");
  expect((await call("manage.activity", feed)).items).toHaveLength(0);
  expect((await send("created")).status).toBe(204);
  await host.reload();
  await send("created");
  await send("resolved");
  const page = await call("manage.activity", feed);
  expect(page.items).toMatchObject([
    { reason: "mismatch", data: { action: "resolved" } },
    { subject: "12", data: { action: "created" }, reason: "matched" },
  ]);
  const item = page.items[1];
  if (!item) throw new Error("Missing delivery");
  const evidence = await call("manage.inspect", { ...ref, eventId: item.eventId });
  expect(evidence.duplicateCount).toBe(1);
  expect(evidence.compared).toContainEqual({ field: "action", expected: "created", actual: "created" });
  expect(JSON.stringify(evidence)).not.toContain("PRIVATE");
  expect((await call("manage.events", { ...ref, limit: 10 })).items).toHaveLength(2);
  const preview = await call("manage.previewGrant", { ...ref, revision: 1, pluginId: recipient });
  expect(preview.fields).toContain("event.data.sentryProjectId");
});

it("deduplicates GitHub issue actions after restart without storing issue content or dispatching work", async () => {
  const { host, call } = setup();
  const config = { repositoryId: "123", action: "opened", authorId: "81" };
  const webhookId = await connect(host, githubScope("123"), "fixture-secret-test");
  const first = await call("manage.create", {
    projectId,
    webhookId,
    name: "triage",
    type: "github.issue",
    config,
    template: { id: "issue-triage", version: 1 },
  });
  const second = await call("manage.create", {
    projectId,
    webhookId,
    name: "pr",
    type: "github.issue",
    config: { ...config, action: "triaged" },
    template: { id: "bug-fix-pr", version: 1 },
  });
  for (const trigger of [first, second])
    await call("manage.activation", { projectId, triggerId: trigger.id, revision: 1, enabled: true });
  const send = (action: string, user = 81, repository = 123, title = "PRIVATE", issue = 456) => {
    const body = JSON.stringify({
      action,
      label: { name: "triaged" },
      repository: { id: repository },
      issue: {
        id: issue,
        number: 10,
        title,
        state: "open",
        labels: [{ name: "bug" }, { name: "triaged" }],
        user: { id: user },
      },
    });
    return host.harness.behavior.fetchHttp("POST", "/webhook", {
      body,
      headers: {
        "x-foundry-webhook": webhookId,
        "content-type": "application/json",
        "x-github-event": "issues",
        "x-hub-signature-256": signGithub("fixture-secret-test", body),
      },
    });
  };
  await send("opened", 82, 123, "PRIVATE", 457);
  await send("opened", 81, 124, "PRIVATE", 458);
  const feed = { projectId, triggerId: first.id, view: "firings", limit: 10 } as const;
  expect((await call("manage.activity", feed)).items).toEqual([]);
  expect((await send("opened")).status).toBe(204);
  await host.reload();
  await send("opened", 81, 123, "PRIVATE_CHANGED");
  await send("labeled");
  expect((await call("manage.activity", feed)).items).toMatchObject([{ subject: "456", data: { action: "opened" } }]);
  expect((await call("manage.activity", { ...feed, triggerId: second.id })).items).toMatchObject([
    { data: { action: "triaged" } },
  ]);
  const history = await host.cli("activity", first.id, "--firings");
  expect(history.stdout).toContain("456");
  expect(history.stdout).not.toContain("PRIVATE");
  expect(host.harness.inspection.sdk.callsTo("threads.spawn")).toEqual([]);
});

it("uses one scheduled event per instant, including pause, reload and disable", async () => {
  vi.useFakeTimers({ now: new Date("2026-06-08T08:59:30Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { host, call } = setup();
  const schedule = { cron: "0 9 * * 1", timeZone: "UTC" };
  const runs = await call("manage.nextRuns", schedule);
  expect(runs[0]).toBe("2026-06-08T09:00:00.000Z");
  const input = {
    projectId,
    name: "weekly",
    type: "cron.tick",
    config: schedule,
    template: { id: "weekly-maintenance", version: 1 },
  } as const;
  await expect(call("manage.create", { ...input, config: { ...schedule, cron: "broken" } })).rejects.toMatchObject({
    message: "invalid_schedule",
  });
  const trigger = await call("manage.create", input);
  const ref = { projectId, triggerId: trigger.id, revision: 1 };
  const activity = () => call("manage.activity", { projectId, triggerId: trigger.id, view: "decisions", limit: 10 });
  void host.harness.behavior.runService("schedules");
  await call("manage.activation", { ...ref, enabled: true });
  vi.advanceTimersByTime(30_000);
  expect((await activity()).items).toMatchObject([{ reason: "matched", occurredAt: runs[0] }]);
  await host.reload();
  vi.setSystemTime(new Date("2026-06-08T08:59:30Z"));
  void host.harness.behavior.runService("schedules");
  vi.advanceTimersByTime(30_000);
  expect((await activity()).items).toHaveLength(1);
  await call("manage.pause", { paused: true });
  vi.advanceTimersByTime(7 * 86_400_000);
  await call("manage.pause", { paused: false });
  await call("manage.activation", { ...ref, enabled: false });
  vi.advanceTimersByTime(7 * 86_400_000);
  expect((await activity()).items).toMatchObject([{ reason: "paused" }, { reason: "matched" }]);
});

it("keeps parent IDs private while routing child and top-level BB events across reload", async () => {
  const { call, host } = setup();
  for (const scope of ["root", "child"] as const) {
    const name = scope + "-threads";
    const trigger = await call("manage.create", {
      projectId,
      name,
      type: thread,
      config: {},
      template: { id: name, version: 1 },
    });
    expect(trigger).toMatchObject({ type: thread, config: { scope } });
    await call("manage.activation", { projectId, triggerId: trigger.id, revision: 1, enabled: true });
  }
  await host.reload();
  await host.emit("thr_parent");
  await host.emit("thr_spawned", "codex", projectId, "thr_PRIVATE");
  const parent = await host.cli("activity", "root-threads", "--firings");
  const child = await host.cli("activity", "child-threads", "--firings");
  expect(parent.stdout).toContain("thr_parent");
  expect(parent.stdout).not.toContain("thr_spawned");
  expect(child.stdout).toContain("thr_spawned");
  expect(child.stdout).not.toMatch(/thr_PRIVATE|thr_parent/);
});

it("isolates receiver methods, paths and secrets from each other", async () => {
  const { host } = setup();
  const { behavior } = host.harness;
  const webhookId = await connect(host, githubScope("1"), "github-test-secret");
  const body = "{}";
  const wrong = signHmac("sentry-test", body);
  expect(
    (
      await behavior.fetchHttp("POST", "/webhook", {
        body,
        headers: {
          "x-foundry-webhook": webhookId,
          "content-type": "application/json",
          "x-github-event": "ping",
          "x-hub-signature-256": "sha256=" + wrong,
        },
      })
    ).status,
  ).toBe(401);
  for (const [method, path] of [
    ["GET", "/sentry"],
    ["POST", "/github/extra"],
    ["POST", "/manage"],
  ] as const) {
    await expect(behavior.fetchHttp(method, path)).rejects.toThrow("no http route");
  }
});

it("archives without recording more decisions, keeps evidence and restores disabled across reload", async () => {
  const { host, call } = setup();
  const trigger = await call("manage.create", { projectId, type: thread, name: "watch", config: {} });
  const ref = { projectId, triggerId: trigger.id, revision: 1 };
  await call("manage.activation", { ...ref, enabled: true });
  const grant = await call("manage.grant", { ...ref, pluginId: recipient });
  await host.emit("first");
  const archive = { ...ref, archived: true };
  await expect(call("manage.archive", { ...archive, revision: 2 })).rejects.toMatchObject({
    message: "revision_conflict",
  });
  await expect(call("manage.archive", { ...archive, projectId: "proj_other" })).rejects.toMatchObject({
    message: "trigger_not_found",
  });
  expect(await call("manage.archive", archive)).toMatchObject({ enabled: false, archived: true });
  await host.reload();
  await host.emit("later");
  const scope = { projectId, search: "", limit: 10 };
  expect(await call("manage.list", { ...scope, status: "all" })).toMatchObject({ items: [], projectEmpty: false });
  expect(await call("manage.list", { ...scope, status: "archived" })).toMatchObject({
    items: [{ id: trigger.id, archived: true }],
  });
  expect(await call("manage.detail", { projectId, triggerId: trigger.id })).toMatchObject({
    subscriptions: [{ state: "suspended" }],
  });
  await expect(call("manage.activation", { ...ref, enabled: true })).rejects.toMatchObject({
    message: "trigger_archived",
  });
  await expect(call("manage.edit", { ...ref, config: {}, seenGrants: [grant.subscriptionId] })).rejects.toMatchObject({
    message: "trigger_archived",
  });
  const history = await call("manage.activity", { projectId, triggerId: trigger.id, view: "decisions", limit: 10 });
  expect(history.items.map(({ subject }) => subject)).toEqual(["first"]);
  expect(await host.json("restore", "watch", "--revision", "1")).toMatchObject({ enabled: false, name: "watch" });
  expect((await call("manage.list", { ...scope, status: "archived" })).items).toEqual([]);
  expect((await call("manage.list", { ...scope, status: "disabled" })).items).toHaveLength(1);
  await call("manage.activation", { ...ref, enabled: true });
  expect(await call("manage.detail", { projectId, triggerId: trigger.id })).toMatchObject({
    subscriptions: [{ state: "active", subscriptionId: grant.subscriptionId }],
  });
});

it("guards every new client-only operation against plugin calls", async () => {
  const { host } = setup();
  const target = { projectId, triggerId: "trg_fixture", revision: 1 };
  for (const [method, input] of [
    ["feed.pending", { projectId: null }],
    ["feed.list", { projectId: null, outcome: "review", limit: 5 }],
    ["discovery.get", { projectId }],
    ["webhooks.list", {}],
    ["manage.archive", { ...target, archived: true }],
    ["tasks.dismiss", { ...target, eventId: "evt_fixture", confirm: true }],
  ] as const) {
    await expect(
      host.harness.behavior.callRpc(method, input, { experimental_caller: { kind: "plugin", pluginId: recipient } }),
    ).rejects.toMatchObject({ code: "forbidden", message: "client_caller_required" });
  }
});

it("filters events before pagination and rejects a cursor from another source", async () => {
  const { call } = setup();
  for (const name of ["alpha", "bravo", "charlie"]) {
    await call("manage.create", { projectId, name, type: name === "alpha" ? thread : "bb.thread.failed", config: {} });
  }
  const scope = { projectId, search: "", status: "disabled", limit: 1, type: "bb.thread.failed" } as const;
  const first = await call("manage.list", scope);
  expect(first.items.map((item) => item.name)).toEqual(["bravo"]);
  const cursor = first.nextCursor;
  if (!cursor) throw new Error("Expected another matching trigger");
  const next = await call("manage.list", { ...scope, cursor });
  expect(next.items.map((item) => item.name)).toEqual(["charlie"]);
  expect(next.nextCursor).toBeNull();
  await expect(call("manage.list", { ...scope, type: thread, cursor })).rejects.toMatchObject({
    message: "invalid_cursor",
  });
  await expect(call("manage.list", { ...scope, type: "cron.tick" })).resolves.toMatchObject({
    projectEmpty: false,
    items: [],
  });
});
