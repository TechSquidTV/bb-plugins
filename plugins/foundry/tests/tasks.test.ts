import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, onTestFinished, test } from "vite-plus/test";
import type { TaskPlan } from "../src/core/tasks";
import { createTaskGateway, presetFingerprint, taskSearchLimit } from "../src/tasks/gateway";
import { fakeTasks, type TasksCall as Call, type TasksHandlers } from "./tasks-fixture";

const project = "proj_main";
const trackers = [
  { id: "T1", name: "Main", prefix: "MAIN", linkedBbProjectId: project, color: "blue" },
  { id: "T2", name: "Other", prefix: "OTH", linkedBbProjectId: "proj_other", color: "red" },
  { id: "T3", name: "Loose", prefix: "LOOSE", linkedBbProjectId: null, color: "red" },
];
const preset = {
  id: "P1",
  name: "Fix",
  providerId: "codex",
  modelId: "gpt",
  reasoningLevel: "high",
  serviceTier: null,
  permissionMode: "auto",
  environmentKind: "new-worktree",
  baseBranch: null,
  machineId: null,
  instructions: "PRIVATE_INSTRUCTIONS",
  builtin: false,
  createdAt: "2026-12-12T00:00:00.000Z",
};
const plan: TaskPlan = {
  trackerId: "T1",
  reference: null,
  title: "Investigate",
  instructions: "",
  status: "todo",
  mode: "review",
};

function setup(overrides: TasksHandlers = {}) {
  const tasks = new Map([
    ["A", { id: "A", projectId: "T1", key: "MAIN-1", title: "First", status: "todo", description: "PRIVATE" }],
    ["B", { id: "B", projectId: "T2", key: "OTH-1", title: "Elsewhere", status: "todo", description: "" }],
    ["C", { id: "C", projectId: "T1", key: "MAIN-2", title: "Busy", status: "in_progress", description: "" }],
  ]);
  const presets = [preset];
  const fake = fakeTasks({
    listProjects: () => ({ projects: trackers }),
    listTasks: (input) => ({
      tasks: [...tasks.values()].filter((task) => task.projectId === input["projectId"]),
      nextCursor: "next",
    }),
    getTask: (input) => ({ task: tasks.get(String(input["taskId"])) ?? null }),
    createTask: (input) => ({
      ok: true,
      task: { id: "N", projectId: input["projectId"], key: "MAIN-3", title: input["title"], status: input["status"] },
    }),
    listPresets: () => ({ presets }),
    delegate: () => ({ threadId: "thr_worker" }),
    ...overrides,
  });
  const host = createFakePluginHost({ pluginId: "foundry", sdk: { plugins: { callRpc: fake.callRpc } } });
  onTestFinished(() => host.harness.lifecycle.dispose());
  return { gateway: createTaskGateway(host.bb), calls: fake.calls, tasks, presets };
}

const writes = (calls: Call[]) => calls.filter(({ method }) => method === "createTask" || method === "delegate");

test("lists only trackers linked to the BB project", async () => {
  const { gateway } = setup();
  await expect(gateway.projects(project)).resolves.toEqual([{ id: "T1", prefix: "MAIN", name: "Main" }]);
  await expect(gateway.projects("proj_none")).resolves.toEqual([]);
});

test("searches a linked tracker with a bounded page and keeps keys", async () => {
  const { gateway, calls } = setup();
  const page = await gateway.search({ projectId: project, trackerId: "T1", search: "  MAIN-1 ", cursor: "c1" });
  expect(page).toEqual({
    items: [
      { id: "A", key: "MAIN-1", title: "First", status: "todo" },
      { id: "C", key: "MAIN-2", title: "Busy", status: "in_progress" },
    ],
    nextCursor: "next",
  });
  expect(JSON.stringify(page)).not.toContain("PRIVATE");
  expect(calls.at(-1)).toEqual({
    method: "listTasks",
    input: { projectId: "T1", limit: taskSearchLimit, search: "MAIN-1", cursor: "c1" },
  });
  await gateway.search({ projectId: project, trackerId: "T1", search: " " });
  expect(calls.at(-1)?.input).toEqual({ projectId: "T1", limit: taskSearchLimit });
});

test("refuses trackers from other or no BB projects", async () => {
  const { gateway, calls } = setup();
  for (const trackerId of ["T2", "T3", "missing"]) {
    await expect(gateway.search({ projectId: project, trackerId, search: "" })).rejects.toMatchObject({
      code: "tracker_not_linked",
    });
  }
  expect(calls.some(({ method }) => method === "listTasks")).toBe(false);
});

test("validates references by id, key and linked tracker", async () => {
  const { gateway } = setup();
  await expect(gateway.validate(project, { ...plan, reference: { id: "A", key: "MAIN-1" } })).resolves.toBeUndefined();
  for (const reference of [
    { id: "A", key: "MAIN-9" },
    { id: "B", key: "OTH-1" },
    { id: "Z", key: "MAIN-7" },
  ]) {
    await expect(gateway.validate(project, { ...plan, reference })).rejects.toMatchObject({
      code: "task_not_found",
    });
  }
});

test("creates once, calling beforeSend immediately before the write", async () => {
  const { gateway, calls } = setup();
  const order: string[] = [];
  const result = await gateway.create(
    project,
    { ...plan, reference: { id: "A", key: "MAIN-1" } },
    "Body\n\nRelated: MAIN-1",
    () => {
      order.push(`beforeSend after ${calls.at(-1)?.method ?? "none"}`);
    },
  );
  expect(result).toEqual({ id: "N", key: "MAIN-3" });
  expect(order).toEqual(["beforeSend after listProjects"]);
  expect(calls.map(({ method }) => method)).toEqual(["listProjects", "getTask", "listProjects", "createTask"]);
  expect(calls.at(-1)?.input).toEqual({
    projectId: "T1",
    title: "Investigate",
    description: "Body\n\nRelated: MAIN-1",
    status: "todo",
  });
});

test("revalidates before create and never sends a refused plan", async () => {
  const { gateway, calls, tasks } = setup();
  tasks.delete("A");
  let sent = 0;
  await expect(
    gateway.create(project, { ...plan, reference: { id: "A", key: "MAIN-1" } }, "x", () => {
      sent++;
    }),
  ).rejects.toMatchObject({ code: "task_not_found" });
  await expect(
    gateway.create("proj_other", plan, "x", () => {
      sent++;
    }),
  ).rejects.toMatchObject({ code: "tracker_not_linked" });
  expect(sent).toBe(0);
  expect(writes(calls)).toEqual([]);
});

test("propagates write failures without retrying", async () => {
  const failure = new Error("transport");
  const { gateway, calls } = setup({
    createTask: () => {
      throw failure;
    },
  });
  let sent = 0;
  await expect(
    gateway.create(project, plan, "x", () => {
      sent++;
    }),
  ).rejects.toBe(failure);
  expect([sent, writes(calls).length]).toEqual([1, 1]);
  const refused = setup({
    createTask: () => ({ ok: false, error: { code: "task_parent_invalid", message: "PRIVATE" } }),
  });
  await expect(refused.gateway.create(project, plan, "x", () => {})).rejects.toMatchObject({
    code: "tasks_unavailable",
    message: "tasks_unavailable",
  });
  const blocked = setup();
  const thrown = new Error("blocked");
  await expect(
    blocked.gateway.create(project, plan, "x", () => {
      throw thrown;
    }),
  ).rejects.toBe(thrown);
  expect(writes(blocked.calls)).toEqual([]);
});

test("summarises presets without instructions and fingerprints what they change", async () => {
  const { gateway, presets } = setup();
  const [summary] = await gateway.presets();
  expect(summary).toEqual({
    id: "P1",
    name: "Fix",
    providerId: "codex",
    modelId: "gpt",
    reasoningLevel: "high",
    serviceTier: null,
    permissionMode: "auto",
    environmentKind: "new-worktree",
    fingerprint: presetFingerprint(preset),
  });
  expect(JSON.stringify(summary)).not.toContain("PRIVATE");
  for (const change of [
    { instructions: "other" },
    { permissionMode: "full" },
    { machineId: "host" },
    { baseBranch: "dev" },
  ]) {
    expect(presetFingerprint({ ...preset, ...change })).not.toBe(summary?.fingerprint);
  }
  presets.push({ ...preset, id: "P2", permissionMode: "unknown" });
  expect((await gateway.presets()).map(({ id }) => id)).toEqual(["P1"]);
});

test("dispatches a ready task with a pinned preset once", async () => {
  const { gateway, calls } = setup();
  const order: string[] = [];
  const threadId = await gateway.dispatch(
    project,
    "T1",
    { id: "A", key: "MAIN-1" },
    "P1",
    presetFingerprint(preset),
    () => {
      order.push(...calls.map(({ method }) => method));
    },
  );
  expect(threadId).toBe("thr_worker");
  expect(order).toEqual(["listProjects", "getTask", "listPresets", "getTask", "listProjects"]);
  expect(writes(calls)).toEqual([{ method: "delegate", input: { taskId: "A", presetId: "P1" } }]);
});

test.each([
  ["tracker", "tracker_not_linked"],
  ["status", "task_not_ready"],
  ["preset", "preset_changed"],
])("refuses dispatch when the %s changes during preflight", async (change, code) => {
  let linked = true;
  let status = "todo";
  let currentPreset = preset;
  const { gateway, calls } = setup({
    listProjects: () => ({ projects: linked ? trackers : trackers.slice(1) }),
    getTask: () => {
      if (change === "preset") currentPreset = { ...preset, instructions: "edited" };
      return { task: { id: "A", key: "MAIN-1", projectId: "T1", title: "First", status } };
    },
    listPresets: () => {
      if (change === "tracker") linked = false;
      if (change === "status") status = "in_progress";
      return { presets: [currentPreset] };
    },
  });
  await expect(
    gateway.dispatch(project, "T1", { id: "A", key: "MAIN-1" }, "P1", presetFingerprint(preset), () => {
      throw new Error("unexpected write");
    }),
  ).rejects.toMatchObject({ code });
  expect(writes(calls)).toEqual([]);
});

test("refuses dispatch when linkage, preset or task state changed", async () => {
  const { gateway, calls, presets } = setup();
  const fingerprint = presetFingerprint(preset);
  const ready = { id: "A", key: "MAIN-1" };
  const never = () => {
    throw new Error("sent");
  };
  await expect(gateway.dispatch("proj_other", "T1", ready, "P1", fingerprint, never)).rejects.toMatchObject({
    code: "tracker_not_linked",
  });
  await expect(gateway.dispatch(project, "T1", ready, "P9", fingerprint, never)).rejects.toMatchObject({
    code: "preset_changed",
  });
  await expect(gateway.dispatch(project, "T1", ready, "P1", "0".repeat(64), never)).rejects.toMatchObject({
    code: "preset_changed",
  });
  await expect(
    gateway.dispatch(project, "T1", { id: "B", key: "OTH-1" }, "P1", fingerprint, never),
  ).rejects.toMatchObject({ code: "task_not_found" });
  await expect(
    gateway.dispatch(project, "T1", { id: "C", key: "MAIN-2" }, "P1", fingerprint, never),
  ).rejects.toMatchObject({ code: "task_not_ready" });
  presets[0] = { ...preset, instructions: "edited" };
  await expect(gateway.dispatch(project, "T1", ready, "P1", fingerprint, never)).rejects.toMatchObject({
    code: "preset_changed",
  });
  expect(writes(calls)).toEqual([]);
});

test("propagates delegate failures without retrying", async () => {
  const failure = new Error("spawn failed");
  const { gateway, calls } = setup({
    delegate: () => {
      throw failure;
    },
  });
  await expect(
    gateway.dispatch(project, "T1", { id: "A", key: "MAIN-1" }, "P1", presetFingerprint(preset), () => {}),
  ).rejects.toBe(failure);
  expect(writes(calls)).toHaveLength(1);
});
