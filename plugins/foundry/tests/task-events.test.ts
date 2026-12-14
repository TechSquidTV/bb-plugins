import { experimental_PluginRpcCallError } from "@get-bb/plugin-sdk";
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { eventType } from "../src/core/sources";
import { describeSource } from "../src/core/variables";
import type { Ledger } from "../src/ports";
import { createLedger } from "../src/ledger";
import { createWebhookStore } from "../src/webhooks/store";
import { registerSources } from "../src/sources";
import { registerTaskEvents, taskChangedMethod } from "../src/tasks/events";
import { activate, otherProject, project } from "./ledger-fixture";

const trackers = new Map([
  [project, [{ id: "trk_main", name: "Foundry", prefix: "TRG" }]],
  [otherProject, []],
]);

function setup(withSources = false) {
  const host = createFakePluginHost({ pluginId: "foundry" });
  onTestFinished(() => host.harness.lifecycle.dispose());
  const ledger = createLedger(host.bb.storage.database());
  if (withSources)
    registerSources(
      host.bb,
      ledger,
      async (id) => trackers.get(id) ?? [],
      createWebhookStore(
        host.bb,
        ledger,
        () => {},
        () => {},
      ),
    );
  else registerTaskEvents(host.bb, ledger, async (projectId) => trackers.get(projectId) ?? []);
  return { host, ledger };
}

const change = {
  projectId: project,
  trackerId: "trk_main",
  taskId: "task_1",
  taskKey: "TRG-1",
  change: "status",
  status: "in_review",
  changeId: "act_1",
  occurredAt: "2026-12-12T10:00:00.000Z",
  origin: "person",
};

function send(host: ReturnType<typeof setup>["host"], input: object, pluginId = "tasks") {
  return host.harness.behavior.callRpc(taskChangedMethod, input, { experimental_caller: { kind: "plugin", pluginId } });
}

async function refusal(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  if (!(error instanceof experimental_PluginRpcCallError)) throw new Error("Expected a refusal");
  return { code: error.code, message: error.message };
}

function firings(ledger: Ledger, triggerId: string) {
  return ledger.activity(project, triggerId, "firings", 10).items;
}

describe("bb.task.changed", () => {
  it("keeps the existing source order and describes the task source", () => {
    expect(eventType.options.slice(0, 4)).toEqual(["bb.thread.created", "github.issue", "sentry.issue", "cron.tick"]);
    expect(describeSource("bb.task.changed")).toMatchObject({
      icon: "bb",
      subject: "Task ID",
      fields: [
        { name: "change", required: false },
        { name: "status", required: false },
        { name: "taskId", required: false },
      ],
    });
  });

  it("records a trusted change once per change ID and matches conditions", async () => {
    const { host, ledger } = setup();
    const review = activate(ledger, "in-review", {
      type: "bb.task.changed",
      config: { change: "status", status: "in_review" },
    });
    const created = activate(ledger, "created", { type: "bb.task.changed", config: { change: "created" } });

    await expect(send(host, change)).resolves.toEqual({ outcome: "recorded" });
    await expect(send(host, change)).resolves.toEqual({ outcome: "recorded" });
    await send(host, { ...change, changeId: "act_2", status: "done" });

    const [firing, ...rest] = firings(ledger, review.id);
    expect(rest).toEqual([]);
    expect(firing).toMatchObject({
      subject: "task_1",
      data: { change: "status", status: "in_review", taskId: "task_1", taskKey: "TRG-1" },
    });
    expect(firings(ledger, created.id)).toEqual([]);
  });

  it("keeps task and change IDs with colons distinct", async () => {
    const { host, ledger } = setup();
    const trigger = activate(ledger, "any-task", { type: "bb.task.changed", config: {} });
    await send(host, { ...change, taskId: "a:b", changeId: "c" });
    await send(host, { ...change, taskId: "a", changeId: "b:c" });
    expect(firings(ledger, trigger.id)).toHaveLength(2);
  });
  it("refuses callers other than the Tasks plugin, including clients", async () => {
    const { host, ledger } = setup();
    const trigger = activate(ledger, "any-task", { type: "bb.task.changed", config: {} });
    expect(await refusal(send(host, change, "impostor"))).toEqual({
      code: "forbidden",
      message: "tasks_caller_required",
    });
    const client = host.harness.behavior.callRpc(taskChangedMethod, change, {
      experimental_caller: { kind: "client" },
    });
    expect(await refusal(client)).toEqual({ code: "forbidden", message: "tasks_caller_required" });
    expect(firings(ledger, trigger.id)).toEqual([]);
  });

  it("binds the project to its linked tracker and key prefix", async () => {
    const { host, ledger } = setup();
    const trigger = activate(ledger, "any-task", { type: "bb.task.changed", config: {} });
    activate(ledger, "other", { type: "bb.task.changed", config: {} }, otherProject);
    expect(await refusal(send(host, { ...change, projectId: otherProject }))).toEqual({
      code: "forbidden",
      message: "tracker_not_in_project",
    });
    expect(await refusal(send(host, { ...change, taskKey: "OPS-1" }))).toEqual({
      code: "invalid",
      message: "task_key_mismatch",
    });
    expect(firings(ledger, trigger.id)).toEqual([]);
  });

  it("ignores changes that a trigger consumer caused", async () => {
    const { host, ledger } = setup();
    const trigger = activate(ledger, "any-task", { type: "bb.task.changed", config: {} });
    await expect(send(host, { ...change, origin: "trigger" })).resolves.toEqual({ outcome: "ignored_trigger_origin" });
    expect(firings(ledger, trigger.id)).toEqual([]);
  });

  it("rejects unknown fields such as titles", async () => {
    const { host } = setup();
    expect((await refusal(send(host, { ...change, title: "PRIVATE_TITLE" }))).code).toBe("invalid_input");
  });
});

describe("bb.thread.failed", () => {
  it("records each failure transition once, without error text or titles", async () => {
    const { host, ledger } = setup(true);
    const trigger = activate(ledger, "failed-codex", {
      type: "bb.thread.failed",
      config: { providerId: "codex", scope: "child" },
    });
    const failed = (turnRequestId: string, updatedAt: number) =>
      host.harness.behavior.emitThreadEvent("thread.failed", {
        thread: makeThreadResponse({
          id: "thr_1",
          projectId: project,
          providerId: "codex",
          parentThreadId: "thr_parent",
          updatedAt,
          status: "error",
          title: "PRIVATE_TITLE",
          failedTurn: { turnRequestId, inputAccepted: true, retryQueued: false },
        }),
        error: "PRIVATE_ERROR",
      });
    const first = Date.parse("2026-12-12T10:00:00.000Z");
    await failed("turn_1", first);
    await failed("turn_1", first + 1_000);
    await failed("turn_2", first + 60_000);

    const items = firings(ledger, trigger.id);
    expect(items.map(({ occurredAt }) => occurredAt)).toEqual(["2026-12-12T10:01:00.000Z", "2026-12-12T10:00:00.000Z"]);
    expect(items[0]).toMatchObject({ subject: "thr_1", data: { scope: "child", providerId: "codex" } });
    expect(JSON.stringify(items)).not.toMatch(/PRIVATE|thr_parent/);
  });
});
