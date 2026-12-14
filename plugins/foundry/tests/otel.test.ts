import { registerProvider } from "./trace-fixture";
import { startHost } from "./host";
import { connect, githubScope, signHmac } from "./webhook-fixture";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { type ReadableSpan } from "@opentelemetry/sdk-trace-base";
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished } from "vite-plus/test";
import { managementContract } from "../src/management-contract";
import type { TaskPlan } from "../src/core/tasks";
import triggers from "../src/server";
import { projectId, projects } from "./fixtures";
import { fakeTasks } from "./tasks-fixture";

const tracker = { id: "tracker", prefix: "XX", name: "Linked tracker", linkedBbProjectId: projectId };
const plan: TaskPlan = {
  mode: "review",
  title: "PRIVATE_TITLE",
  instructions: "PRIVATE_INSTRUCTIONS",
  trackerId: tracker.id,
  status: "todo",
  reference: null,
};
const task = { id: "t1", projectId: tracker.id, key: "XX-1", status: "todo", title: "PRIVATE_TITLE" };
const preset = {
  id: "pr1",
  name: "Investigate",
  modelId: "test",
  providerId: "codex",
  reasoningLevel: "high",
  permissionMode: "auto",
  environmentKind: "project-default",
  baseBranch: null,
  machineId: null,
  instructions: "PRIVATE_PRESET",
  serviceTier: null,
};

function setup() {
  const tasks = fakeTasks({
    listProjects: () => ({ projects: [tracker] }),
    createTask: () => ({ ok: true, task }),
    getTask: () => ({ task }),
    listPresets: () => ({ presets: [preset] }),
    delegate: () => ({ threadId: "thr_worker" }),
  });
  let host = createFakePluginHost({
    pluginId: "foundry",
    sdk: {
      projects: { list: async () => [...projects], get: async () => projects[0] ?? Promise.reject(new Error()) },
      plugins: { callRpc: tasks.callRpc },
    },
  });
  triggers(host.bb);
  onTestFinished(() => host.harness.lifecycle.dispose());
  const call = (method: string, input: object) =>
    host.harness.behavior.callRpc(method, input, { experimental_caller: { kind: "client" } });
  let created: { projectId: string; triggerId: string; revision: number } | undefined;

  async function fire(id: string) {
    if (!created) {
      const trigger = managementContract["manage.create"].output.parse(
        await call("manage.create", { name: "new-threads", projectId, type: "bb.thread.created", config: {}, plan }),
      );
      created = { projectId, triggerId: trigger.id, revision: 1 };
      await call("manage.activation", { ...created, enabled: true });
    }
    await host.harness.behavior.emitThreadEvent("thread.created", {
      thread: makeThreadResponse({ id, projectId, title: "PRIVATE_THREAD", createdAt: Date.now() }),
    });
    const { items } = managementContract["manage.activity"].output.parse(
      await call("manage.activity", { projectId, triggerId: created.triggerId, view: "decisions", limit: 10 }),
    );
    return { ...created, eventId: items[0]?.eventId, confirm: true };
  }
  const create = (input: Awaited<ReturnType<typeof fire>>) => call("tasks.create", input);
  async function dispatch(input: Awaited<ReturnType<typeof fire>>) {
    const [selected] = managementContract["tasks.presets"].output.parse(await call("tasks.presets", {}));
    return call("tasks.dispatch", { ...input, presetId: preset.id, fingerprint: selected?.fingerprint });
  }
  const contexts = () =>
    host.bb.storage.database().prepare<[], { n: number }>("SELECT count(*) AS n FROM trigger_trace_context").get()?.n;
  return {
    fire,
    create,
    dispatch,
    contexts,
    logs: () => JSON.stringify(host.harness.logEntries),
    reload: async () => {
      host = await host.harness.lifecycle.reload(triggers);
    },
  };
}

const named = (spans: ReadableSpan[], name: string) => spans.find((span) => span.name === name);
const parentOf = (span: ReadableSpan | undefined) => span?.parentSpanContext?.spanId;

it("reports a firing and its actions as one trace to whatever provider is registered", async () => {
  const otel = setup();
  // Registered after Foundry loaded, as a plugin that loads later would.
  const exporter = registerProvider();
  const input = await otel.fire("thr_source");
  await otel.create(input);
  await expect(otel.dispatch(input)).resolves.toMatchObject({ dispatch: "started", threadId: "thr_worker" });

  const spans = exporter.getFinishedSpans();
  expect(spans.map(({ name }) => name)).toEqual(["process bb.thread.created", "create task", "start agent"]);
  const [firing, created, started] = [
    named(spans, "process bb.thread.created"),
    named(spans, "create task"),
    named(spans, "start agent"),
  ];
  expect(firing).toMatchObject({ kind: SpanKind.CONSUMER, instrumentationScope: { name: "bb-foundry" } });
  expect(parentOf(firing)).toBeUndefined();
  expect(firing?.attributes).toMatchObject({
    "cloudevents.event_type": "bb.thread.created",
    "cloudevents.event_source": "bb",
    "cloudevents.event_subject": "thr_source",
    "foundry.project.id": projectId,
    "foundry.trigger.name": "new-threads",
    "foundry.trigger.revision": 1,
  });
  for (const child of [created, started]) {
    expect(child?.kind).toBe(SpanKind.CLIENT);
    expect(child?.spanContext().traceId).toBe(firing?.spanContext().traceId);
    expect(parentOf(child)).toBe(firing?.spanContext().spanId);
  }
  expect(created?.attributes).toMatchObject({ "foundry.task.key": "XX-1", "foundry.task.outcome": "created" });
  expect(created?.status.code).toBe(SpanStatusCode.OK);
  expect(started?.attributes).toMatchObject({
    "gen_ai.conversation.id": "thr_worker",
    "foundry.preset.id": "pr1",
    "foundry.dispatch.outcome": "started",
    "foundry.firing.id": firing?.attributes["foundry.firing.id"],
  });
  expect(JSON.stringify(spans.map(({ name, attributes }) => ({ name, attributes })))).not.toContain("PRIVATE");
});

it("is a no-op without a provider and keeps no trace context", async () => {
  const otel = setup();
  const input = await otel.fire("thr_quiet");
  await otel.create(input);
  await expect(otel.dispatch(input)).resolves.toMatchObject({ dispatch: "started" });
  expect(otel.contexts()).toBe(0);
  expect(otel.logs()).not.toContain("OpenTelemetry");
});

it("joins a later action to its firing's trace across a reload", async () => {
  const exporter = registerProvider();
  const otel = setup();
  const input = await otel.fire("thr_reload");
  await otel.create(input);
  await otel.reload();
  await otel.dispatch(input);
  const spans = exporter.getFinishedSpans();
  const firing = named(spans, "process bb.thread.created");
  expect(parentOf(named(spans, "start agent"))).toBe(firing?.spanContext().spanId);
  expect(spans).toHaveLength(3);
});

it("reports an action on a firing recorded before the provider as its own trace", async () => {
  const otel = setup();
  const input = await otel.fire("thr_early");
  const exporter = registerProvider();
  await otel.create(input);
  const [created] = exporter.getFinishedSpans();
  expect(created?.name).toBe("create task");
  expect(parentOf(created)).toBeUndefined();
  expect(created?.attributes["foundry.firing.id"]).toMatch(/^fire_/);
});

it("excludes endpoints, credentials, headers and issue text from webhook spans", async () => {
  const exporter = registerProvider();
  const host = startHost();
  const secret = "PRIVATE_SIGNING_KEY";
  const id = await connect(host, githubScope("8"), secret);
  await host.json(
    "create",
    "issue",
    "--on",
    "github.issue",
    "--where",
    "repositoryId=8",
    "--where",
    "action=opened",
    "--webhook",
    id,
  );
  await host.json("enable", "issue", "--revision", "1");
  const body = JSON.stringify({
    repository: { id: 8 },
    action: "opened",
    issue: { id: 3, user: { id: 4 }, number: 5, body: "PRIVATE_CONTENT" },
  });
  const signature = signHmac(secret, body);
  const response = await host.harness.behavior.fetchHttp("POST", "/webhook", {
    body,
    headers: {
      "x-foundry-webhook": id,
      "content-type": "application/json",
      "x-github-event": "issues",
      "x-private": "PRIVATE_HEADER",
      "x-hub-signature-256": "sha256=" + signature,
    },
  });
  expect(response.status).toBe(204);
  const spans = exporter.getFinishedSpans();
  expect(spans).toHaveLength(1);
  const encoded = JSON.stringify(spans.map(({ name, attributes, events }) => ({ name, attributes, events })));
  for (const field of [id, signature, "PRIVATE", "/webhook"]) expect(encoded).not.toContain(field);
});
