import type { PluginCliContext } from "@get-bb/plugin-sdk";
import { expect, it } from "vite-plus/test";
import { describeSource } from "../src/core/variables";
import { errors } from "../src/core/errors";
import { presetSchema } from "../src/core/preset";
import type { TaskPlan } from "../src/core/tasks";
import { z } from "zod";
import { activityItem } from "../src/core/views";
import { startHost, cliResult, eventList } from "./host";
import { projectId } from "./fixtures";
import { fakeTasks } from "./tasks-fixture";

const activity = z.object({ items: activityItem.array() });
const create = ["create", "new-codex", "--on", "bb.thread.created", "--where", "providerId=codex"];
const tracker = { id: "tracker_demo", prefix: "DEMO", name: "Demo Tasks" };
const plan = {
  trackerId: tracker.id,
  reference: null,
  title: "Review new thread",
  instructions: "Check the context.",
  status: "todo",
  mode: "review",
} satisfies TaskPlan;
const task = { id: "task_demo", projectId: tracker.id, key: "DEMO-1", title: plan.title, status: plan.status };
const preset = {
  id: "preset_demo",
  name: "Review",
  providerId: "codex",
  modelId: "gpt",
  reasoningLevel: "high",
  serviceTier: null,
  permissionMode: "auto",
  environmentKind: "project-default",
  baseBranch: null,
  machineId: null,
  instructions: "Private preset instructions",
};

function setup() {
  const host = startHost();
  const run = async (argv: string[], ctx: PluginCliContext) => {
    const result = await host.harness.behavior.runCli([...argv, "--json"], ctx);
    const body: unknown = JSON.parse(result.stdout);
    return { exitCode: result.exitCode, body };
  };
  return { ...host, run };
}

function setupTasks() {
  const host = setup();
  const searches: unknown[] = [];
  const tasks = fakeTasks({
    listProjects: () => ({ projects: [{ ...tracker, linkedBbProjectId: projectId }] }),
    listTasks: (input) => {
      searches.push(input);
      return { tasks: [task], nextCursor: "next" };
    },
    listPresets: () => ({ presets: [preset] }),
    getTask: () => ({ task }),
    createTask: () => ({ ok: true, task }),
    delegate: () => ({ threadId: "thr_worker" }),
  });
  host.harness.sdk.stub("plugins.callRpc", tasks.callRpc);
  return { ...host, calls: tasks.methods, searches };
}

it("refuses unknown projects before creating a rule from the CLI", async () => {
  const { error, harness } = setup();
  expect(await error(...create, "--project", "proj_missing")).toMatchObject({ code: "project_not_found" });
  expect(harness.inspection.sdk.callsTo("projects.get")).toHaveLength(1);
});

it("publishes every command with help, and describes sources without a project", async () => {
  const { harness, run } = setup();
  expect(harness.inspection.registrations.cli?.commands.map((command) => command.name)).toEqual([
    "library-list",
    "workers-list",
    "runs-list",
    "factory-sync",
    "factory-export",
    "factory-import",
    "workers-run",
    "status",
    "pause",
    "resume",
    "sources",
    "describe",
    "catalog",
    "schedule",
    "webhooks",
    "create",
    "edit",
    "archive",
    "restore",
    "enable",
    "disable",
    "show",
    "list",
    "test",
    "discard",
    "activity",
    "inspect",
    "events",
    "subscribe",
    "unsubscribe",
    "tasks-projects",
    "tasks-search",
    "tasks-presets",
    "tasks-create",
    "tasks-dismiss",
    "tasks-dispatch",
    "sentry-orgs",
    "sentry-projects",
    "sentry-connect",
  ]);
  const help = await harness.behavior.runCli(["create", "--help"]);
  expect(help.stdout).toContain("--where <field=value>");
  expect(help.stdout).toContain("--template <id[@version]>");
  expect(help.stdout).toContain("--plan <json>");
  const listed = await run(["sources"], {});
  expect(
    z
      .array(z.object({ type: z.string() }))
      .parse(cliResult.parse(listed.body)["sources"])
      .map(({ type }) => type),
  ).toEqual([
    "bb.thread.created",
    "github.issue",
    "sentry.issue",
    "cron.tick",
    "bb.task.changed",
    "bb.thread.failed",
    "custom.webhook",
    "github.pull_request",
  ]);
  expect((await run(["describe", "sentry.issue"], {})).body).toEqual(describeSource("sentry.issue"));
  expect(cliResult.parse((await run(["describe", "nope"], {})).body).error?.code).toBe("unsupported_event_type");
  expect(cliResult.parse((await run(["catalog", "--search", "sentry"], {})).body)["templates"]).not.toHaveLength(0);
  expect(cliResult.parse((await run(["catalog", "--search", "task-todo"], {})).body)["templates"]).toEqual([
    expect.objectContaining({ id: "task-todo", type: "bb.task.changed" }),
  ]);
  expect((await run(["webhooks"], {})).body).toEqual([]);
});

it("validates Tasks plan JSON and creates, preserves, replaces or clears the plan", async () => {
  const { calls, error, json, harness } = setupTasks();
  for (const invalid of [
    "{",
    "null",
    JSON.stringify({ ...plan, mode: "invalid" }),
    JSON.stringify({ ...plan, extra: true }),
  ]) {
    expect(await error(...create, "--plan", invalid)).toMatchObject({ code: "invalid_task_plan" });
  }
  expect(calls).toEqual([]);
  const created = await json(...create, "--plan", JSON.stringify(plan));
  const reordered = JSON.stringify(Object.fromEntries(Object.entries(plan).reverse()));
  expect(await json(...create, "--plan", reordered)).toEqual(created);
  expect(await error(...create, "--plan", JSON.stringify({ ...plan, title: "Other" }))).toMatchObject({
    code: "plan_conflict",
    message: errors.plan_conflict.message,
  });
  expect(await json("show", "new-codex")).toMatchObject({ plan });
  expect((await harness.behavior.runCli(["show", "new-codex"], { projectId })).stdout).not.toContain("History only");
  expect(await json("list")).toMatchObject({ items: [{ name: "new-codex", taskMode: "review" }] });
  const edit = ["edit", "new-codex", "--revision"];
  const replacement = { ...plan, title: "Follow up" };
  const replace = ["--plan", JSON.stringify(replacement)];
  expect(await error(...edit, "1", ...replace, "--clear-plan")).toMatchObject({ code: "unexpected_argument" });
  expect(await json(...edit, "1", ...replace, "--preview")).toMatchObject({
    revision: 1,
    nextRevision: 2,
    plan: replacement,
  });
  expect(await json("show", "new-codex")).toMatchObject({ plan });
  await json(...edit, "1", "--where", "scope=root");
  expect(await json("show", "new-codex")).toMatchObject({ plan, trigger: { revision: 2 } });
  await json(...edit, "2", ...replace);
  expect(await json("show", "new-codex")).toMatchObject({ plan: replacement, trigger: { revision: 3 } });
  expect(await json(...edit, "3", "--clear-plan", "--preview")).toMatchObject({ plan: null });
  await json(...edit, "3", "--clear-plan");
  expect(await json("show", "new-codex")).toMatchObject({ plan: null, trigger: { revision: 4 } });
});

it("requires separate confirmation to enable an automatic Tasks plan", async () => {
  const { error, json } = setupTasks();
  await json(...create, "--plan", JSON.stringify({ ...plan, mode: "automatic" }));
  const enable = ["enable", "new-codex", "--revision", "1"];
  expect(await error(...enable)).toMatchObject({ code: "task_confirmation" });
  expect(await error(...enable, "--confirm-automatic=false")).toMatchObject({ code: "task_confirmation" });
  expect(await json(...enable, "--confirm-automatic")).toMatchObject({ enabled: true });
});

it("discovers linked trackers, pages reference search and lists preset fingerprints", async () => {
  const { calls, error, searches, json, run } = setupTasks();
  expect(await json("tasks", "projects")).toEqual({ projectId, projects: [tracker] });
  expect((await run(["tasks", "projects", "--project", "proj_other"], {})).body).toEqual({
    projectId: "proj_other",
    projects: [],
  });
  expect(cliResult.parse((await run(["tasks", "projects"], {})).body).error?.code).toBe("project_required");
  expect(await error("tasks", "search")).toMatchObject({ code: "missing_required" });
  expect(await error("tasks", "search", "--tracker", tracker.id, "--search", "x".repeat(129))).toMatchObject({
    code: "invalid_task_search",
  });
  expect(await json("tasks", "search", "--tracker", tracker.id, "--search", task.key, "--cursor", "current")).toEqual({
    projectId,
    items: [{ id: task.id, key: task.key, title: task.title, status: task.status }],
    nextCursor: "next",
  });
  expect(searches).toMatchObject([{ projectId: tracker.id, search: task.key, cursor: "current" }]);
  const listed = cliResult.parse((await run(["tasks", "presets"], {})).body);
  expect(presetSchema.array().parse(listed["presets"])).toMatchObject([{ id: preset.id }]);
  expect(JSON.stringify(listed)).not.toContain(preset.instructions);
  expect(calls).toEqual(["listProjects", "listProjects", "listProjects", "listTasks", "listPresets"]);
});

it("creates and dispatches only after explicitly confirming each action for a firing", async () => {
  const { calls, emit, error, json } = setupTasks();
  const trigger = z.object({ id: z.string() }).parse(await json(...create, "--plan", JSON.stringify(plan)));
  await json("enable", "new-codex", "--revision", "1");
  await emit("thr_1");
  const { items } = activity.parse(await json("activity", "new-codex", "--firings"));
  const event = items[0]?.eventId ?? "";
  expect(event).toBeTruthy();
  const firing = ["--revision", "1", "--event", event];
  const make = ["tasks", "create", "new-codex", ...firing];
  expect(await error("tasks", "create", "new-codex", "--revision", "1", "--confirm")).toMatchObject({
    code: "missing_required",
  });
  expect(await error(...make)).toMatchObject({ code: "missing_required" });
  expect(await error(...make, "--confirm=false")).toMatchObject({ code: "missing_required" });
  expect(calls).not.toContain("createTask");
  expect(await json(...make, "--confirm")).toMatchObject({ state: "created", task: { id: task.id, key: task.key } });
  const { presets } = z.object({ presets: presetSchema.array() }).parse(await json("tasks", "presets"));
  const dispatch = ["tasks", "dispatch", trigger.id, ...firing, "--preset", preset.id];
  expect(await error(...dispatch, "--confirm")).toMatchObject({ code: "missing_required" });
  const dispatchWithFingerprint = [...dispatch, "--fingerprint", presets[0]?.fingerprint ?? ""];
  expect(await error(...dispatchWithFingerprint)).toMatchObject({ code: "missing_required" });
  expect(await error(...dispatchWithFingerprint, "--confirm=false")).toMatchObject({ code: "missing_required" });
  expect(calls).not.toContain("delegate");
  expect(await json(...dispatchWithFingerprint, "--confirm")).toMatchObject({ threadId: "thr_worker" });
  expect(calls.filter((method) => method === "createTask" || method === "delegate")).toEqual([
    "createTask",
    "delegate",
  ]);
});

it("requires a project, or infers one from the thread, and prints shared error text", async () => {
  const { run } = setup();
  expect(await run(create, {})).toEqual({
    exitCode: 1,
    body: {
      ok: false,
      error: {
        code: "project_required",
        message: errors.project_required.message,
        hint: errors.project_required.hint,
      },
    },
  });
  expect((await run(create, { threadId: "thr_1" })).body).toMatchObject({
    projectId,
    name: "new-codex",
    revision: 1,
    enabled: false,
  });
  expect((await run([...create, "--project", "proj_other"], {})).body).toMatchObject({ projectId: "proj_other" });
});

it("reports malformed worker and factory input as usage or shared errors, never an internal failure", async () => {
  const { error } = setup();
  const start = ["workers", "run", "reviewer", "--revision", "1", "--request", "Review", "--id", crypto.randomUUID()];
  const shared = (code: keyof typeof errors) => ({ code, message: errors[code].message, hint: errors[code].hint });

  expect(await error(...start, "--permission", "auto")).toMatchObject({ code: "missing_required" });
  expect(await error(...start, "--permission", "root", "--confirm")).toMatchObject({ code: "invalid_value" });
  expect(
    await error(
      "workers",
      "run",
      "reviewer",
      "--revision",
      "1",
      "--request",
      "Review",
      "--id",
      "not-a-uuid",
      "--permission",
      "auto",
      "--confirm",
    ),
  ).toEqual(shared("invalid_worker_request"));
  for (const files of ["{not json", '["a.md"]', '{"a.md":7}'])
    expect(await error("factory", "import", "--files", files)).toEqual(shared("unsupported_factory"));
});

it("creates idempotently and rejects malformed or conflicting conditions", async () => {
  const { json, error } = setup();
  const first = await json(...create);
  expect(await json(...create)).toEqual(first);
  expect(await error(...create.slice(0, -1), "providerId=other")).toMatchObject({ code: "trigger_name_conflict" });
  expect(await error("create", "x", "--on", "bb.thread.created", "--where", "title=private")).toMatchObject({
    code: "invalid_config",
  });
  expect(await error("create", "x", "--on", "bb.thread.created", "--where", "providerId")).toMatchObject({
    code: "invalid_config",
  });
  expect(
    await error("create", "x", "--on", "bb.thread.created", "--where", "providerId=a", "--where", "providerId=b"),
  ).toMatchObject({ code: "invalid_config" });
  expect(await error("create", "x", "--on", "cron.tick", "--where", "cron=61 * * * *")).toMatchObject({
    code: "invalid_config",
  });
  expect(await error("create", "x", "--on", "bb.thread.created", "--template", "new-codex")).toMatchObject({
    code: "unexpected_argument",
  });
  expect(await error("create", "x", "--template", "missing")).toMatchObject({ code: "template_changed" });
});

it("creates from a template with overrides and reports its origin", async () => {
  const { json } = setup();
  const created = await json(
    "create",
    "nightly",
    "--template",
    "weekly-maintenance",
    "--where",
    "timeZone=Europe/Paris",
  );
  expect(created).toMatchObject({ type: "cron.tick", config: { timeZone: "Europe/Paris" } });
  const shown = await json("show", "nightly");
  expect(shown["template"]).toEqual({ id: "weekly-maintenance", version: 1 });
  expect(shown["nextRuns"]).toBeNull();
  await json("enable", "nightly", "--revision", "1");
  expect((await json("show", "nightly"))["nextRuns"]).toHaveLength(5);
});

it("previews and merges edits, guarded by revision", async () => {
  const { json, error } = setup();
  await json(...create);
  const preview = await json("edit", "new-codex", "--revision", "1", "--where", "scope=child", "--preview");
  expect(preview).toMatchObject({
    revision: 1,
    nextRevision: 2,
    enabled: false,
    config: { current: { providerId: "codex" }, proposed: { providerId: "codex", scope: "child" } },
  });
  expect(
    await json("edit", "new-codex", "--revision", "1", "--where", "scope=child", "--where", "providerId="),
  ).toMatchObject({ revision: 2, config: { scope: "child" } });
  expect(await error("edit", "new-codex", "--revision", "1", "--where", "scope=root")).toEqual({
    code: "revision_conflict",
    message: errors.revision_conflict.message,
    hint: errors.revision_conflict.hint,
  });
  expect(await error("enable", "new-codex")).toMatchObject({ code: "missing_required" });
});

it("tests samples and retained events, and points to enable while disabled", async () => {
  const { json, error, emit } = setup();
  await json(...create);
  expect(await json("test", "new-codex", "--sample")).toMatchObject({
    matched: true,
    wouldFire: false,
    reason: "disabled",
    projectId,
    next: "bb foundry enable new-codex --revision 1",
    affectedSubscriptions: [],
  });
  expect(await error("test", "new-codex")).toMatchObject({ code: "missing_required" });
  await json("enable", "new-codex", "--revision", "1");
  await emit("thr_other", "claude-code");
  const { items } = eventList.parse(await json("events", "new-codex"));
  expect(items).toHaveLength(1);
  const eventId = items[0]?.id ?? "";
  expect(await json("test", "new-codex", "--event", eventId)).toMatchObject({
    matched: false,
    reason: "mismatch",
    compared: [
      { field: "scope", expected: null, actual: "root" },
      { field: "providerId", expected: "codex", actual: "claude-code" },
    ],
  });
  expect(await error("test", "new-codex", "--event", "evt_missing")).toMatchObject({ code: "event_not_found" });
});

it("records activity and evidence, and pages within limits", async () => {
  const { json, error, emit } = setup();
  await json(...create);
  await json("enable", "new-codex", "--revision", "1");
  await emit("thr_1");
  await emit("thr_2", "claude-code");
  const decisions = activity.parse(await json("activity", "new-codex"));
  expect(decisions.items.map(({ reason }) => reason)).toEqual(["mismatch", "matched"]);
  const firings = activity.parse(await json("activity", "new-codex", "--firings"));
  expect(firings.items).toHaveLength(1);
  const fired = firings.items[0];
  expect(await json("inspect", "new-codex", "--event", fired?.eventId ?? "")).toMatchObject({
    firingId: fired?.firingId,
    duplicateCount: 0,
    event: { type: "bb.thread.created", data: { providerId: "codex", scope: "root" } },
  });
  expect(await error("activity", "new-codex", "--limit", "101")).toMatchObject({ code: "invalid_value" });
  const page = z.object({ nextCursor: z.string() }).parse(await json("activity", "new-codex", "--limit", "1"));
  expect(await json("activity", "new-codex", "--limit", "1", "--cursor", page.nextCursor)).toMatchObject({
    items: [{ reason: "matched" }],
    nextCursor: null,
  });
  expect(await json("list", "--status", "enabled")).toMatchObject({
    projectId,
    items: [{ name: "new-codex", activeSubscriptions: 0 }],
  });
  const show = await setupText(["show", "new-codex"]);
  expect(show).toContain("No subscriptions. History only.");

  async function setupText(argv: string[]) {
    // Notes print only in text mode.
    const host = setup();
    await host.json(...create);
    return (await host.harness.behavior.runCli(argv, { projectId })).stdout;
  }
});

it("previews and confirms grants for installed plugins and scopes revocation to the project", async () => {
  const { json, error, run } = setup();
  await json(...create);
  const args = ["subscribe", "new-codex", "--revision", "1", "--plugin", "dashboard"];
  expect(await error(...args)).toMatchObject({ code: "missing_required" });
  expect(await error("subscribe", "new-codex", "--revision", "1", "--plugin", "absent", "--preview")).toMatchObject({
    code: "recipient_not_installed",
  });
  expect(await error("subscribe", "new-codex", "--revision", "1", "--plugin", "foundry", "--preview")).toMatchObject({
    code: "recipient_not_installed",
  });
  const preview = z.looseObject({ fields: z.array(z.string()) }).parse(await json(...args, "--preview"));
  expect(preview).toMatchObject({ confirmed: false, pluginId: "dashboard" });
  expect(preview.fields.slice(0, 3)).toEqual(["id", "triggerId", "revision"]);
  expect(preview.fields).toContain("event.data.providerId");
  const granted = z
    .object({ subscriptionId: z.string(), confirmed: z.boolean() })
    .parse(await json(...args, "--confirm"));
  expect(granted.confirmed).toBe(true);
  expect((await json("show", "new-codex"))["subscriptions"]).toHaveLength(1);
  expect(
    cliResult.parse((await run(["unsubscribe", granted.subscriptionId, "--project", "proj_other"], {})).body).error
      ?.code,
  ).toBe("subscription_not_found");
  expect(await json("unsubscribe", granted.subscriptionId)).toEqual({
    subscriptionId: granted.subscriptionId,
    state: "revoked",
    projectId,
  });
});

it("prints projectId first for every project command", async () => {
  const { json } = setup();
  const first = async (...argv: string[]) => Object.keys(await json(...argv))[0];
  expect(await first(...create)).toBe("projectId");
  for (const argv of [
    ["show", "new-codex"],
    ["list"],
    ["test", "new-codex", "--sample"],
    ["activity", "new-codex"],
    ["events", "new-codex"],
    ["discard", "new-codex", "--revision", "1"],
  ])
    expect(await first(...argv)).toBe("projectId");
});

it("discards only unused drafts", async () => {
  const { json, error } = setup();
  await json(...create);
  expect(await error("discard", "new-codex", "--revision", "2")).toMatchObject({ code: "revision_conflict" });
  expect(await json("discard", "new-codex", "--revision", "1")).toMatchObject({ projectId });
  expect(await error("show", "new-codex")).toMatchObject({ code: "trigger_not_found" });
});

it("pauses and resumes globally without a project", async () => {
  const { run } = setup();
  expect((await run(["status"], {})).body).toEqual({ scope: "global", paused: false });
  expect((await run(["pause"], {})).body).toEqual({ scope: "global", paused: true });
  expect((await run(["resume"], {})).body).toEqual({ scope: "global", paused: false });
});
