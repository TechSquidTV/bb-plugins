import { createHash } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { TriggerError } from "../core/errors";
import { presetSchema, type Preset } from "../core/preset";
import { taskRef, taskStatus, tracker, type TaskChoice, type TaskPlan, type TaskRef } from "../core/tasks";
import { managementContract } from "../management-contract";

/** The BB Tasks plugin. Foundry reads it and writes to it only through its RPC contract. */
export const tasksPluginId = "tasks";
export const taskSearchLimit = 20;
/** Tasks a preset may start work on. Delegation moves the task to in_progress. */
const dispatchable = new Set(["backlog", "todo"]);

// Narrow views of the installed Tasks schemas (bb/plugins/tasks/shared/contract.ts). Unknown fields are dropped.
const remoteProject = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  linkedBbProjectId: z.string().nullable(),
});
const remoteTask = z.object({
  id: z.string(),
  projectId: z.string(),
  key: z.string(),
  title: z.string(),
  status: taskStatus,
});
const remotePreset = z.object({
  id: z.string(),
  name: z.string(),
  providerId: z.string(),
  modelId: z.string(),
  reasoningLevel: z.string(),
  serviceTier: z.string().nullable(),
  permissionMode: z.string(),
  environmentKind: z.string(),
  baseBranch: z.string().nullable(),
  machineId: z.string().nullable(),
  instructions: z.string(),
});
const outputs = {
  listProjects: z.object({ projects: z.array(remoteProject) }),
  listTasks: z.object({ tasks: z.array(remoteTask), nextCursor: z.string().nullable() }),
  getTask: z.object({ task: remoteTask.nullable() }),
  createTask: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), task: remoteTask }),
    z.object({ ok: z.literal(false) }),
  ]),
  listPresets: z.object({ presets: z.array(remotePreset) }),
  delegate: z.object({ threadId: z.string().startsWith("thr_") }),
};
type Method = keyof typeof outputs;
type RemotePreset = z.infer<typeof remotePreset>;
type Input = Exclude<Parameters<BbPluginApi["sdk"]["plugins"]["callRpc"]>[0]["input"], undefined>;

/** Hash of every preset field that changes what a dispatched worker runs or may do. */
export function presetFingerprint(preset: RemotePreset): string {
  const {
    providerId,
    modelId,
    reasoningLevel,
    serviceTier,
    permissionMode,
    environmentKind,
    baseBranch,
    machineId,
    instructions,
  } = preset;
  return createHash("sha256")
    .update(
      JSON.stringify([
        providerId,
        modelId,
        reasoningLevel,
        serviceTier,
        permissionMode,
        environmentKind,
        baseBranch,
        machineId,
        instructions,
      ]),
    )
    .digest("hex");
}

function summary(preset: RemotePreset): Preset | null {
  const parsed = presetSchema.safeParse({
    id: preset.id,
    name: preset.name,
    providerId: preset.providerId,
    modelId: preset.modelId,
    reasoningLevel: preset.reasoningLevel,
    serviceTier: preset.serviceTier,
    permissionMode: preset.permissionMode,
    environmentKind: preset.environmentKind,
    fingerprint: presetFingerprint(preset),
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Tasks access for one plugin load. Every write revalidates first and is sent at most once.
 * Expected refusals throw a TriggerError without any Tasks payload. Transport and Tasks host errors
 * propagate unchanged: never log their messages, which can include task content.
 */
export function createTaskGateway(bb: Pick<BbPluginApi, "sdk">) {
  const call = <T>(method: Method, input: Input, outputSchema: z.ZodType<T>) =>
    bb.sdk.plugins.callRpc({ pluginId: tasksPluginId, method, input, outputSchema });

  async function projects(projectId: string) {
    const { projects: all } = await call("listProjects", {}, outputs.listProjects);
    return z
      .array(tracker)
      .parse(
        all
          .filter((project) => project.linkedBbProjectId === projectId)
          .map(({ id, prefix, name }) => ({ id, prefix, name })),
      );
  }

  async function requireTracker(projectId: string, trackerId: string) {
    const linked = await projects(projectId);
    if (!linked.some((entry) => entry.id === trackerId)) throw new TriggerError("tracker_not_linked");
    return linked;
  }

  /** The current task behind a reference, if it still lives in a tracker linked to this project. */
  async function current(ref: TaskRef, trackerIds: readonly string[]) {
    const { task } = await call("getTask", { taskId: ref.id }, outputs.getTask);
    return task && task.id === ref.id && task.key === ref.key && trackerIds.includes(task.projectId) ? task : null;
  }

  async function search(raw: z.input<(typeof managementContract)["tasks.search"]["input"]>) {
    const parsed = managementContract["tasks.search"].input.safeParse(raw);
    if (!parsed.success) throw new TriggerError("invalid_task_search");
    const input = parsed.data;
    await requireTracker(input.projectId, input.trackerId);
    const query = input.search.trim();
    const page = await call(
      "listTasks",
      {
        projectId: input.trackerId,
        limit: taskSearchLimit,
        ...(query ? { search: query } : {}),
        ...(input.cursor ? { cursor: input.cursor } : {}),
      },
      outputs.listTasks,
    );
    const items: TaskChoice[] = page.tasks
      .filter((task) => task.projectId === input.trackerId)
      .map(({ id, key, title, status: state }) => ({ id, key, title, status: state }));
    return managementContract["tasks.search"].output.parse({ items, nextCursor: page.nextCursor });
  }

  async function validate(projectId: string, plan: TaskPlan) {
    await validateTask(projectId, plan);
    if (plan.agent) await requirePreset(plan.agent.id, plan.agent.fingerprint);
  }

  async function validateTask(projectId: string, plan: TaskPlan) {
    const linked = await requireTracker(projectId, plan.trackerId);
    if (
      plan.reference &&
      !(await current(
        plan.reference,
        linked.map((entry) => entry.id),
      ))
    ) {
      throw new TriggerError("task_not_found");
    }
  }

  /** Creates exactly one task. `description` is final and already names the reference. */
  async function create(
    projectId: string,
    plan: TaskPlan,
    description: string,
    beforeSend: () => void,
  ): Promise<TaskRef> {
    await validateTask(projectId, plan);
    if (plan.reference) await requireTracker(projectId, plan.trackerId);
    beforeSend();
    const result = await call(
      "createTask",
      { projectId: plan.trackerId, title: plan.title, description, status: plan.status },
      outputs.createTask,
    );
    if (!result.ok || result.task.projectId !== plan.trackerId) throw new TriggerError("tasks_unavailable");
    return taskRef.parse({ id: result.task.id, key: result.task.key });
  }

  const remotePresets = async () => (await call("listPresets", null, outputs.listPresets)).presets;

  async function presets(): Promise<Preset[]> {
    return (await remotePresets()).flatMap((preset) => summary(preset) ?? []);
  }

  async function requirePreset(id: string, fingerprint: string) {
    const preset = (await presets()).find((entry) => entry.id === id);
    if (!preset || preset.fingerprint !== fingerprint) throw new TriggerError("preset_changed");
  }

  async function requireReadyTask(task: TaskRef, trackerId: string) {
    const target = await current(task, [trackerId]);
    if (!target) throw new TriggerError("task_not_found");
    if (!dispatchable.has(target.status)) throw new TriggerError("task_not_ready");
  }

  /** Delegates a task to a pinned preset once and returns the worker thread. */
  async function dispatch(
    projectId: string,
    trackerId: string,
    task: TaskRef,
    presetId: string,
    fingerprint: string,
    beforeSend: () => void,
  ): Promise<string> {
    await requireTracker(projectId, trackerId);
    await requireReadyTask(task, trackerId);
    await requirePreset(presetId, fingerprint);
    // Revalidate after preset lookup. Only Tasks can make these checks atomic with delegate.
    await requireReadyTask(task, trackerId);
    await requireTracker(projectId, trackerId);
    beforeSend();
    const { threadId } = await call("delegate", { taskId: task.id, presetId }, outputs.delegate);
    return threadId;
  }

  return { projects, search, validate, create, presets, dispatch };
}
