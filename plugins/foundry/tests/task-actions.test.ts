import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { managementContract } from "../src/management-contract";
import type { TaskPlan } from "../src/core/tasks";
import triggers from "../src/server";
import { projectId, projects } from "./fixtures";
import { fakeTasks } from "./tasks-fixture";

const tracker = { id: "tracker", prefix: "XX", name: "Linked tracker", linkedBbProjectId: projectId };
const plan: TaskPlan = {
  mode: "review",
  title: "Investigate",
  instructions: "Check event.",
  trackerId: tracker.id,
  status: "todo",
  reference: null,
};
const draft = { name: "issues", projectId, type: "bb.thread.created", config: {} };
const task = { id: "t1", projectId: tracker.id, key: "XX-1", status: "todo", title: "Investigate" };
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
  instructions: "Private",
  serviceTier: null,
};

function setup() {
  const requests: string[] = [];
  const writes = vi.fn(() => ({ ok: true, task }));
  const delegate = vi.fn(() => ({ threadId: "thr_child" }));
  let activePreset = preset;
  let afterCreate = async () => {};
  let projectList = async () => ({ projects: [tracker] });
  const tasks = fakeTasks({
    listProjects: () => projectList(),
    createTask: async (input) => {
      expect(JSON.stringify(input)).not.toContain("PRIVATE_THREAD");
      requests.push(JSON.stringify(input));
      const result = writes();
      await afterCreate();
      return result;
    },
    getTask: () => ({ task }),
    listPresets: () => ({ presets: [activePreset] }),
    delegate: () => delegate(),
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
  async function create(mode: TaskPlan["mode"] = "review") {
    const trigger = managementContract["manage.create"].output.parse(
      await call("manage.create", { ...draft, plan: { ...plan, mode } }),
    );
    return { triggerId: trigger.id, projectId, revision: 1 };
  }
  return {
    create,
    changePreset: () => {
      activePreset = { ...preset, permissionMode: "full" };
    },
    onCreated: (action: () => Promise<void>) => {
      afterCreate = action;
    },
    emitTask: () =>
      host.harness.behavior.callRpc(
        "foundry.taskChanged",
        {
          projectId,
          trackerId: tracker.id,
          taskId: "source",
          taskKey: "XX-2",
          change: "status",
          status: "in_review",
          changeId: "test",
          occurredAt: new Date().toISOString(),
          origin: "person",
        },
        { experimental_caller: { kind: "plugin", pluginId: "tasks" } },
      ),
    call,
    writes,
    delegate,
    requests,
    post: (headers: Record<string, string>, body: string) =>
      host.harness.behavior.fetchHttp("POST", "/webhook", { headers, body }),
    start: () => host.harness.behavior.runService("task-delivery"),
    reload: async () => {
      host = await host.harness.lifecycle.reload(triggers);
    },
    delay: (next: typeof projectList) => {
      projectList = next;
    },
    emit: (id = "thr_first") =>
      host.harness.behavior.emitThreadEvent("thread.created", {
        thread: makeThreadResponse({ id, projectId, title: "PRIVATE_THREAD", createdAt: Date.now() }),
      }),
    activity: async (triggerId: string) =>
      managementContract["manage.activity"].output.parse(
        await call("manage.activity", { projectId, triggerId, view: "decisions", limit: 10 }),
      ).items,
    plugin: () =>
      host.harness.behavior.callRpc(
        "tasks.projects",
        { projectId },
        { experimental_caller: { kind: "plugin", pluginId: "other" } },
      ),
  };
}

it("validates linked trackers before saving and refuses plugin callers", async () => {
  const host = setup();
  await expect(host.plugin()).rejects.toMatchObject({ code: "forbidden" });
  await expect(host.call("manage.create", { ...draft, plan: { ...plan, trackerId: "foreign" } })).rejects.toMatchObject(
    { message: "tracker_not_linked" },
  );
  const ref = await host.create();
  await expect(host.call("manage.detail", ref)).rejects.toMatchObject({ code: "invalid_input" });
  expect(await host.call("manage.detail", { projectId, triggerId: ref.triggerId })).toMatchObject({ plan });
});

it("keeps review and dispatch separate, scopes every action and rejects replay across reload", async () => {
  const host = setup();
  const ref = await host.create();
  await host.call("manage.activation", { ...ref, enabled: true });
  await host.call("manage.test", ref);
  await host.emit();
  expect(host.writes).not.toHaveBeenCalled();
  const input = { ...ref, eventId: (await host.activity(ref.triggerId))[0]?.eventId, confirm: true };
  await expect(host.call("tasks.create", { ...input, confirm: false })).rejects.toMatchObject({
    code: "invalid_input",
  });
  await expect(host.call("tasks.create", { ...input, projectId: "proj_other" })).rejects.toMatchObject({
    message: "trigger_not_found",
  });
  await host.call("manage.pause", { paused: true });
  await expect(host.call("tasks.create", input)).rejects.toMatchObject({ message: "task_ineligible" });
  await host.call("manage.pause", { paused: false });
  const results = await Promise.allSettled([host.call("tasks.create", input), host.call("tasks.create", input)]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(host.writes).toHaveBeenCalledOnce();
  expect(host.delegate).not.toHaveBeenCalled();
  await host.reload();
  await expect(host.call("tasks.create", input)).rejects.toMatchObject({ message: "task_ineligible" });
  expect((await host.activity(ref.triggerId))[0]?.receipt?.task?.key).toBe("XX-1");
  const [selected] = managementContract["tasks.presets"].output.parse(await host.call("tasks.presets", {}));
  const dispatch = { ...input, presetId: preset.id, fingerprint: selected?.fingerprint };
  await expect(host.call("tasks.dispatch", { ...dispatch, fingerprint: "changed" })).rejects.toMatchObject({
    message: "preset_changed",
  });
  expect(host.delegate).not.toHaveBeenCalled();
  await expect(host.call("tasks.dispatch", dispatch)).resolves.toMatchObject({
    dispatch: "started",
    threadId: "thr_child",
  });
  await expect(host.call("tasks.dispatch", dispatch)).rejects.toMatchObject({ message: "task_ineligible" });
  expect(host.delegate).toHaveBeenCalledOnce();
});

it("only enqueues confirmed automatic matches and never retries an uncertain write", async () => {
  const host = setup();
  const ref = await host.create("automatic");
  await expect(host.call("manage.activation", { ...ref, enabled: true })).rejects.toMatchObject({
    message: "task_confirmation",
  });
  await host.call("manage.activation", { ...ref, enabled: true, confirmAutomatic: true });
  const service = host.start();
  host.writes.mockImplementationOnce(() => {
    throw new Error("lost reply");
  });
  await host.emit();
  await host.emit();
  await vi.waitFor(async () => expect((await host.activity(ref.triggerId))[0]?.receipt?.state).toBe("uncertain"));
  service.controller.abort();
  await service.done;
  await host.reload();
  const [decision] = await host.activity(ref.triggerId);
  for (const outcome of ["uncertain", "blocked"]) {
    expect(await host.call("feed.list", { projectId, outcome, limit: 1 })).toMatchObject({
      attention: 1,
      items: [{ item: { receipt: { state: "uncertain" } } }],
    });
  }
  await expect(host.call("tasks.create", { ...ref, eventId: decision?.eventId, confirm: true })).rejects.toMatchObject({
    message: "task_ineligible",
  });
  expect(host.writes).toHaveBeenCalledOnce();
});

it("rechecks eligibility after asynchronous tracker lookup before sending", async () => {
  const host = setup();
  const ref = await host.create();
  await host.call("manage.activation", { ...ref, enabled: true });
  await host.emit();
  const [decision] = await host.activity(ref.triggerId);
  let resume = () => {};
  const barrier = new Promise<void>((resolve) => {
    resume = resolve;
  });
  host.delay(async () => {
    await barrier;
    return { projects: [tracker] };
  });
  const delivery = host.call("tasks.create", { ...ref, eventId: decision?.eventId, confirm: true });
  await vi.waitFor(async () => expect((await host.activity(ref.triggerId))[0]?.receipt?.state).toBe("pending"));
  expect(await host.call("feed.list", { projectId, outcome: "pending", limit: 1 })).toMatchObject({
    attention: 0,
    items: [{ item: { receipt: { state: "pending" } } }],
  });
  await host.call("manage.activation", { ...ref, enabled: false });
  await host.call("manage.activation", { ...ref, enabled: true });
  resume();
  await expect(delivery).resolves.toMatchObject({ state: "blocked" });
  expect(await host.call("feed.list", { projectId, outcome: "blocked", limit: 1 })).toMatchObject({
    attention: 1,
    pending: 0,
    items: [{ item: { receipt: { state: "blocked" } } }],
  });
  expect(host.writes).not.toHaveBeenCalled();
});

it("does not replay unsent tasks after pause, enable or reload, and delivers the next match once", async () => {
  const host = setup();
  const ref = await host.create("automatic");
  const enable = () => host.call("manage.activation", { ...ref, enabled: true, confirmAutomatic: true });
  await enable();
  await host.emit("thr_pause");
  await host.call("manage.pause", { paused: true });
  await host.call("manage.pause", { paused: false });
  await host.emit("thr_disable");
  await host.call("manage.activation", { ...ref, enabled: false });
  await enable();
  expect((await host.activity(ref.triggerId)).map((row) => row.receipt?.state)).toEqual(["blocked", "blocked"]);
  await host.emit("thr_reload");
  await host.reload();
  const service = host.start();
  await host.emit("thr_ok");
  await host.emit("thr_ok");
  await vi.waitFor(async () =>
    expect((await host.activity(ref.triggerId)).map((row) => row.receipt?.state)).toEqual([
      "created",
      "blocked",
      "blocked",
      "blocked",
    ]),
  );
  service.controller.abort();
  await service.done;
  expect(host.writes).toHaveBeenCalledOnce();
  expect(host.delegate).not.toHaveBeenCalled();
});

async function bindRepositories(host: ReturnType<typeof setup>) {
  const result = await host.call("webhooks.save", {
    secret: "repository-fixture-key",
    settings: {
      label: "Repositories",
      provider: "github",
      scopes: ["10", "20", "30", "42"].map((repositoryId) => ({
        projectId: repositoryId === "30" ? "proj_other" : projectId,
        type: "github.issue",
        config: { repositoryId },
      })),
    },
  });
  return managementContract["webhooks.save"].output.parse(result).id;
}

it("groups saved repository choices by project and resource before limiting results", async () => {
  const host = setup();
  const webhookId = await bindRepositories(host);
  const input = { type: "github.issue", projectId };
  const save = (name: string, repositoryId: string, project = projectId) =>
    host.call("manage.create", {
      ...input,
      webhookId,
      projectId: project,
      name,
      config: { repositoryId, action: "opened" },
    });
  await save("issue", "10");
  await save("another", "10");
  await save("foreign", "30", "proj_other");
  await save("triage", "20");
  expect(await host.call("resources.list", input)).toEqual({
    items: [
      { label: "another", config: { repositoryId: "10" } },
      { label: "triage", config: { repositoryId: "20" } },
    ],
  });
});

it.each([false, true])(
  "renders the same preview and Tasks request after reload with event details %s",
  async (includeEventDetails) => {
    const host = setup();
    const named = {
      ...draft,
      displayName: "Investigate new threads",
      plan: {
        ...plan,
        includeEventDetails,
        title: "Investigate {{thread.providerId}} thread",
        instructions: "Review {{thread.id}} on {{formatted.date}} for {{trigger.name}}",
      },
    };
    const trigger = managementContract["manage.create"].output.parse(await host.call("manage.create", named));
    const ref = { projectId, triggerId: trigger.id, revision: 1 };
    await host.call("manage.activation", { ...ref, enabled: true });
    await host.emit();
    await host.reload();
    const list = await host.call("manage.list", { projectId, search: "INVESTIGATE NEW", status: "all", limit: 10 });
    expect(list).toMatchObject({ items: [{ displayName: named.displayName }] });
    const input = { ...ref, eventId: (await host.activity(ref.triggerId))[0]?.eventId };
    const preview = managementContract["manage.test"].output.parse(await host.call("manage.test", input));
    expect(preview.outputs).toMatchObject({
      thread: { id: "thr_first" },
      trigger: { name: named.displayName, id: trigger.id, revision: 1 },
      event: { id: input.eventId },
    });
    expect(preview.generated?.title).toMatch(/^Investigate \S+ thread$/);
    expect(preview.generated?.description).toContain("Review thr_first");
    expect(preview.generated?.description).toContain(named.displayName);
    expect(preview.generated?.description.includes("Event data (untrusted)")).toBe(includeEventDetails);
    expect(host.requests).toHaveLength(0);
    await host.call("tasks.create", { ...input, confirm: true });
    expect(host.requests).toHaveLength(1);
    expect(JSON.parse(host.requests[0] ?? "{}")).toEqual({
      projectId: tracker.id,
      status: "todo",
      ...preview.generated,
    });
  },
);

it("refuses variables outside the source before saving a plan", async () => {
  const host = setup();
  await expect(
    host.call("manage.create", { ...draft, plan: { ...plan, title: "{{issue.number}}" } }),
  ).rejects.toMatchObject({ message: "invalid_template" });
  const ref = await host.create();
  await expect(
    host.call("manage.edit", {
      ...ref,
      config: {},
      seenGrants: [],
      plan: { ...plan, instructions: "{{subject.toString()}}" },
    }),
  ).rejects.toMatchObject({ message: "invalid_template" });
  expect(await host.call("manage.detail", { projectId, triggerId: ref.triggerId })).toMatchObject({ plan });
});

it("keeps named resources scoped, deduplicates suggested IDs and leaves triggers intact on removal", async () => {
  const host = setup();
  const scope = { type: "github.issue", projectId };
  const config = { repositoryId: "42" };
  await host.call("manage.create", {
    ...scope,
    webhookId: await bindRepositories(host),
    name: "existing",
    config: { ...config, action: "opened" },
  });
  await expect(
    host.call("resources.save", { ...scope, label: "Test", config: { ...config, secret: "unsafe" } }),
  ).rejects.toMatchObject({ message: "invalid_config" });
  const result = await host.call("resources.save", { ...scope, label: "Test", config });
  expect(await host.call("resources.save", { ...scope, label: "Updated", config })).toEqual(result);
  await host.reload();
  const id = managementContract["resources.save"].output.parse(result).id;
  expect(await host.call("resources.list", scope)).toEqual({ items: [{ id, label: "Updated", config }] });
  expect(await host.call("resources.list", { ...scope, projectId: "proj_other" })).toEqual({ items: [] });
  expect(await host.call("resources.remove", { projectId: "proj_other", id })).toEqual({ removed: false });
  expect(await host.call("resources.remove", { projectId, id })).toEqual({ removed: true });
  expect(await host.call("resources.list", scope)).toEqual({ items: [{ label: "existing", config }] });
});

it("filters and pages a review inbox before limiting and dismisses exactly one retained proposal", async () => {
  const host = setup();
  const ref = await host.create();
  await host.call("manage.activation", { ...ref, enabled: true });
  await host.emit("thr_first");
  await host.emit("thr_second");
  const query = { projectId: null, outcome: "review", limit: 1 };
  const page = async (input: object) =>
    managementContract["feed.list"].output.parse(await host.call("feed.list", input));
  const first = await page(query);
  expect(first.pending).toBe(2);
  expect(first.items[0]?.item.subject).toBe("thr_second");
  expect(first.items[0]?.plan).toEqual(plan);
  expect(first.nextCursor).toBeTruthy();
  const next = { ...query, cursor: first.nextCursor };
  expect((await page(next)).items[0]?.item.subject).toBe("thr_first");
  for (const changed of [{ projectId }, { type: "github.issue" }, { outcome: "all" }]) {
    await expect(page({ ...next, ...changed })).rejects.toMatchObject({ message: "invalid_cursor" });
  }
  expect(await page({ ...query, projectId: "proj_other" })).toMatchObject({ pending: 0, items: [] });
  expect(await page({ ...query, type: "github.issue" })).toMatchObject({ pending: 0, projectPending: 2, items: [] });
  const input = { ...ref, eventId: first.items[0]?.item.eventId, confirm: true };
  await expect(host.call("tasks.dismiss", { ...input, confirm: false })).rejects.toMatchObject({
    code: "invalid_input",
  });
  await host.call("manage.pause", { paused: true });
  expect(await page(query)).toMatchObject({ paused: true, pending: 2 });
  await expect(host.call("tasks.dismiss", input)).rejects.toMatchObject({ message: "task_ineligible" });
  await host.call("manage.pause", { paused: false });
  await host.call("tasks.dismiss", input);
  await host.reload();
  expect(await host.call("feed.pending", { projectId })).toEqual({ pending: 1 });
  expect((await page({ ...query, outcome: "dismissed" })).items[0]?.item.receipt?.state).toBe("dismissed");
  expect((await page(query)).items[0]?.item.subject).toBe("thr_first");
  for (const action of ["tasks.dismiss", "tasks.create"]) {
    await expect(host.call(action, input)).rejects.toMatchObject({ message: "task_ineligible" });
  }
  expect(host.writes).not.toHaveBeenCalled();
});

it("sends one-off review edits once without changing the saved plan and refuses stale reviews", async () => {
  const host = setup();
  const ref = await host.create();
  await host.call("manage.activation", { ...ref, enabled: true });
  await host.emit();
  const eventId = (await host.activity(ref.triggerId))[0]?.eventId;
  const override = { title: "One task", description: "Use **only** these instructions" };
  const input = { ...ref, eventId, confirm: true, override };
  await expect(
    host.call("tasks.create", { ...input, override: { ...override, trackerId: "other" } }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    host.call("tasks.create", { ...input, override: { ...override, title: "bad\ntitle" } }),
  ).rejects.toMatchObject({ code: "invalid_input" });
  await host.call("tasks.create", input);
  expect(host.requests.map((request): unknown => JSON.parse(request))).toEqual([
    { projectId: tracker.id, status: "todo", ...override },
  ]);
  expect(await host.call("feed.pending", { projectId })).toEqual({ pending: 0 });
  expect(await host.call("feed.list", { projectId, outcome: "created", limit: 5 })).toMatchObject({
    items: [{ plan, item: { receipt: { task: { key: "XX-1" } } } }],
  });
  await host.emit("thr_second");
  const second = { ...input, eventId: (await host.activity(ref.triggerId))[0]?.eventId };
  await host.call("manage.edit", { ...ref, config: {}, seenGrants: [] });
  await host.call("manage.activation", { ...ref, revision: 2, enabled: true });
  expect(await host.call("feed.pending", { projectId })).toEqual({ pending: 0 });
  expect((await host.activity(ref.triggerId))[0]).toMatchObject({ revision: 1, taskMode: "review" });
  await expect(host.call("tasks.create", second)).rejects.toMatchObject({ message: "revision_conflict" });
  expect(host.writes).toHaveBeenCalledOnce();
});

it("serializes create and dismissal so a firing has only one outcome", async () => {
  const host = setup();
  const ref = await host.create();
  await host.call("manage.activation", { ...ref, enabled: true });
  await host.emit();
  const input = { ...ref, confirm: true, eventId: (await host.activity(ref.triggerId))[0]?.eventId };
  const results = await Promise.allSettled([host.call("tasks.create", input), host.call("tasks.dismiss", input)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const receipt = (await host.activity(ref.triggerId))[0]?.receipt;
  expect(["created", "dismissed"]).toContain(receipt?.state);
  expect(host.requests).toHaveLength(receipt?.state === "created" ? 1 : 0);
});

it("keeps the automatic hourly budget across reload and leaves excess work available for review", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-12T09:01:00Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const host = setup();
  const ref = await host.create("automatic");
  await host.call("manage.activation", { ...ref, enabled: true, confirmAutomatic: true });
  const first = host.start();
  for (let i = 0; i < 10; i++) await host.emit("thr_" + i);
  await vi.waitFor(() => expect(host.writes).toHaveBeenCalledTimes(10));
  first.controller.abort();
  await first.done;
  await host.reload();
  const next = host.start();
  await host.emit("thr_limit");
  await vi.waitFor(async () =>
    expect((await host.activity(ref.triggerId))[0]?.receipt).toMatchObject({ state: "blocked", limit: "trigger" }),
  );
  expect(host.writes).toHaveBeenCalledTimes(10);
  const item = (await host.activity(ref.triggerId))[0];
  await host.call("tasks.create", { ...ref, eventId: item?.eventId, confirm: true });
  vi.setSystemTime(Date.now() + 3600000);
  await host.emit("thr_next_hour");
  await vi.waitFor(() => expect(host.writes).toHaveBeenCalledTimes(12));
  next.controller.abort();
  await next.done;
});

it("shares the installation budget across triggers without dropping firing evidence", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-12T09:01:00Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const host = setup();
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) {
    const trigger = managementContract["manage.create"].output.parse(
      await host.call("manage.create", { ...draft, name: "issue-" + i, plan: { ...plan, mode: "automatic" } }),
    );
    ids.push(trigger.id);
    await host.call("manage.activation", {
      triggerId: trigger.id,
      projectId,
      revision: 1,
      enabled: true,
      confirmAutomatic: true,
    });
  }
  const service = host.start();
  for (let i = 0; i < 9; i++) await host.emit("thr_" + i);
  await vi.waitFor(async () => {
    const items = (await Promise.all(ids.map((id) => host.activity(id)))).flat();
    expect(items).toHaveLength(54);
    expect(items.filter((item) => item.receipt?.limit === "installation")).toHaveLength(4);
  });
  service.controller.abort();
  await service.done;
  expect(host.writes).toHaveBeenCalledTimes(50);
});

it("enforces manual review for bearer webhooks on create and revision changes", async () => {
  const host = setup();
  const config = { eventName: "deploy" };
  const settings = {
    provider: "custom",
    label: "Deploy",
    custom: { auth: "bearer", deliveryId: "id", eventName: "type" },
    scopes: [{ type: "custom.webhook", config, projectId }],
  };
  const target = managementContract["webhooks.save"].output.parse(
    await host.call("webhooks.save", {
      settings,
      secret: "TEST_BEARER_TOKEN",
    }),
  );
  await host.call("webhooks.enable", { ...target, enabled: true });
  const input = { projectId, name: "deploy", type: "custom.webhook", config, webhookId: target.id };
  const automatic = { ...plan, mode: "automatic" };
  await expect(host.call("manage.create", { ...input, plan: automatic })).rejects.toMatchObject({
    message: "bearer_review",
  });
  const trigger = managementContract["manage.create"].output.parse(
    await host.call("manage.create", { ...input, plan }),
  );
  await expect(
    host.call("manage.edit", {
      projectId,
      triggerId: trigger.id,
      revision: 1,
      config: {},
      seenGrants: [],
      plan: automatic,
    }),
  ).rejects.toMatchObject({ message: "bearer_review" });
  expect(host.writes).not.toHaveBeenCalled();
  expect(host.delegate).not.toHaveBeenCalled();
});

it("uses only mapped outputs and preserves Test results for a blank rendered title", async () => {
  const host = setup();
  const config = { eventName: "deploy" };
  const secret = "test-token-for-deploy";
  const target = managementContract["webhooks.save"].output.parse(
    await host.call("webhooks.save", {
      settings: {
        provider: "custom",
        label: "Deploy",
        custom: { auth: "bearer", deliveryId: "id", eventName: "type", status: "state" },
        scopes: [{ type: "custom.webhook", projectId, config }],
      },
      secret,
    }),
  );
  await host.call("webhooks.enable", { ...target, enabled: true });
  const input = { projectId, name: "deploy", type: "custom.webhook", config, webhookId: target.id };
  await expect(host.call("manage.create", { ...input, plan: { ...plan, title: "{{value}}" } })).rejects.toMatchObject({
    message: "invalid_template",
  });
  const trigger = managementContract["manage.create"].output.parse(
    await host.call("manage.create", {
      ...input,
      plan: { ...plan, title: "{{status}}", includeEventDetails: true },
    }),
  );
  const ref = { projectId, triggerId: trigger.id, revision: trigger.revision };
  const sample = managementContract["manage.test"].output.parse(await host.call("manage.test", ref));
  expect(sample.outputs).toMatchObject({ status: "failed", resource: "", value: "" });
  expect(sample.compared).toContainEqual({ field: "value", expected: null, actual: "" });
  expect(sample.generated?.title).toBe('[untrusted event data: "failed"]');
  expect(sample.generated?.description).not.toContain("Resource");
  await host.call("manage.activation", { ...ref, enabled: true });
  const response = await host.post(
    { "content-type": "application/json", "x-foundry-webhook": target.id, "x-foundry-bearer": secret },
    JSON.stringify({ id: "msg_42", type: "deploy", state: "   " }),
  );
  expect(response.status).toBe(204);
  const [decision] = await host.activity(trigger.id);
  expect(decision?.eventId).toBeTruthy();
  const result = managementContract["manage.test"].output.parse(
    await host.call("manage.test", { ...ref, eventId: decision?.eventId }),
  );
  expect(result).toMatchObject({
    matched: true,
    wouldFire: true,
    outputs: { status: "   " },
    generationError: "empty_title",
  });
  expect(result.generated).toBeUndefined();
  expect(host.writes).not.toHaveBeenCalled();
});

it.each(["success", "changed preset", "pause", "lost reply"])(
  "delegates only a newly created task with an approved preset (%s)",
  async (scenario) => {
    const host = setup();
    const [selected] = managementContract["tasks.presets"].output.parse(await host.call("tasks.presets", {}));
    if (!selected) throw new Error("Missing preset");
    const agent = { id: selected.id, fingerprint: selected.fingerprint };
    const automatic = { ...plan, mode: "automatic", agent };
    await expect(host.call("manage.create", { ...draft, plan: automatic })).rejects.toMatchObject({
      message: "agent_loop",
    });
    const input = { ...draft, type: "bb.task.changed", config: { change: "status" }, plan: automatic };
    const trigger = managementContract["manage.create"].output.parse(await host.call("manage.create", input));
    const enable = { projectId, triggerId: trigger.id, revision: 1, enabled: true, confirmAutomatic: true };
    await expect(host.call("manage.activation", enable)).rejects.toMatchObject({ message: "agent_confirmation" });
    await host.call("manage.activation", { ...enable, confirmAgent: true });
    if (scenario === "changed preset") host.changePreset();
    if (scenario === "pause")
      host.onCreated(async () => {
        await host.call("manage.pause", { paused: true });
        await host.call("manage.pause", { paused: false });
      });
    if (scenario === "lost reply")
      host.delegate.mockImplementationOnce(() => {
        throw new Error("Lost reply");
      });
    const service = host.start();
    await host.emitTask();
    await host.emitTask();
    const dispatch = scenario === "success" ? "started" : scenario === "lost reply" ? "uncertain" : null;
    await vi.waitFor(async () =>
      expect((await host.activity(trigger.id))[0]?.receipt).toMatchObject({
        state: "created",
        dispatch,
        threadId: dispatch === "started" ? "thr_child" : null,
      }),
    );
    service.controller.abort();
    await service.done;
    await host.reload();
    expect((await host.activity(trigger.id))[0]?.receipt?.dispatch).toBe(dispatch);
    const feed = (outcome: string, type = "bb.task.changed") =>
      host.call("feed.list", { projectId, outcome, type, limit: 1 });
    const attention = dispatch === "started" ? 0 : 1;
    expect(await feed("blocked")).toMatchObject({
      attention,
      items: attention ? [{ item: { runsAgent: true, receipt: { dispatch } } }] : [],
    });
    expect(await feed("blocked", "github.issue")).toMatchObject({ attention: 0, items: [] });
    expect(await feed("started")).toMatchObject({
      items: dispatch === "started" ? [{ item: { receipt: { dispatch } } }] : [],
    });
    expect(await feed("uncertain")).toMatchObject({
      items: dispatch === "uncertain" ? [{ item: { receipt: { dispatch } } }] : [],
    });
    expect(host.writes).toHaveBeenCalledOnce();
    expect(host.delegate).toHaveBeenCalledTimes(dispatch ? 1 : 0);
  },
);
