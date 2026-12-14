import {
  experimental_PluginRpcRefusal,
  type BbPluginApi,
  type ExperimentalPluginRpcCaller,
  type PluginRpcContract,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { id } from "../core/schema";
import { taskChange } from "../core/sources";
import { taskStatus, type tracker } from "../core/tasks";
import type { Ledger } from "../ports";
import { tasksPluginId } from "./gateway";

export const taskChangedMethod = "foundry.taskChanged";

/**
 * Who caused the change, as the producer knows it. `trigger` marks a task that
 * a Foundry consumer created or moved, so it never becomes another firing.
 */
const taskOrigin = z.enum(["person", "agent", "trigger"]);

const taskChangedInput = z.strictObject({
  projectId: id,
  trackerId: id,
  taskId: id,
  taskKey: id,
  change: taskChange,
  status: taskStatus,
  /** Stable for one change. A redelivery with the same ID is recorded once. */
  changeId: id,
  occurredAt: z.iso.datetime({ offset: true }),
  origin: taskOrigin,
});

const taskEventsContract = {
  [taskChangedMethod]: {
    experimental_description:
      "Report one task creation or status change. Only the Tasks plugin may call this. Records a match and runs nothing.",
    input: taskChangedInput,
    output: z.strictObject({ outcome: z.enum(["recorded", "ignored_trigger_origin"]) }),
  },
} satisfies PluginRpcContract;

/** Resolve the trackers linked to a BB project. */
export type ProjectTrackers = (projectId: string) => Promise<z.infer<typeof tracker>[]>;

function refuse(code: "forbidden" | "invalid", message: string): never {
  throw new experimental_PluginRpcRefusal({ code, message });
}

function requireTasks(caller: ExperimentalPluginRpcCaller) {
  if (caller.kind !== "plugin" || caller.pluginId !== tasksPluginId) refuse("forbidden", "tasks_caller_required");
}

/** Accept trusted task changes. The handler records a match and never dispatches work. */
export function registerTaskEvents(bb: BbPluginApi, ledger: Pick<Ledger, "ingest">, trackers: ProjectTrackers) {
  bb.rpc.register(
    taskEventsContract,
    {
      async [taskChangedMethod](input, { experimental_caller }) {
        requireTasks(experimental_caller);
        if (input.origin === "trigger") return { outcome: "ignored_trigger_origin" as const };

        // Bind the reported project to the tracker Tasks links to it, so a task never fires in another project.
        const linked = (await trackers(input.projectId)).find(({ id: trackerId }) => trackerId === input.trackerId);
        if (!linked) refuse("forbidden", "tracker_not_in_project");
        if (!input.taskKey.startsWith(linked.prefix + "-")) refuse("invalid", "task_key_mismatch");

        try {
          ledger.ingest(
            {
              type: "bb.task.changed",
              subject: input.taskId,
              occurredAt: new Date(input.occurredAt).toISOString(),
              data: { change: input.change, status: input.status, taskId: input.taskId, taskKey: input.taskKey },
              key: JSON.stringify(["task", input.trackerId, input.taskId, input.changeId]),
            },
            input.projectId,
          );
        } catch {
          bb.log.warn("Foundry dropped a task change. Check plugin storage.");
          throw new Error("task_change_not_recorded");
        }
        return { outcome: "recorded" as const };
      },
    },
    { experimental_discoverable: true },
  );
}
