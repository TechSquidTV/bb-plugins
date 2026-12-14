import type { BbPluginApi, PluginThreadEventPayloads } from "@get-bb/plugin-sdk";
import type { Ledger, WebhookStore } from "./ports";
import { scheduleTick } from "./core/schedule";
import { startSchedules } from "./schedule";
import { registerTaskEvents, type ProjectTrackers } from "./tasks/events";
import { registerWebhooks } from "./webhooks/ingress";

type ThreadSnapshot = PluginThreadEventPayloads["thread.created"]["thread"];
type ThreadType = "bb.thread.created" | "bb.thread.failed";

/** Connect every event source to the ledger. Sources observe. They never dispatch work. */
export function registerSources(
  bb: BbPluginApi,
  ledger: Ledger,
  projects: ProjectTrackers,
  hooks: WebhookStore,
  changed?: () => void,
) {
  // Read identifiers only. Titles, prompts and error text never leave the callback.
  function captureThread(type: ThreadType, thread: ThreadSnapshot, key: string, at: number) {
    try {
      ledger.ingest(
        {
          type,
          subject: thread.id,
          key,
          occurredAt: new Date(at).toISOString(),
          data: { providerId: thread.providerId, scope: thread.parentThreadId ? "child" : "root" },
        },
        thread.projectId,
      );
    } catch {
      // Do not put thread content or raw database errors in host logs.
      bb.log.warn("Foundry dropped a thread event. Check plugin storage and event metadata.");
    }
  }

  bb.events.on("thread.created", ({ thread }) => {
    captureThread("bb.thread.created", thread, thread.id, thread.createdAt);
  });
  // A thread can fail again after it recovers. Each failed turn is its own transition, so redelivery of
  // one failure is a duplicate. Without a failed turn, the update time identifies the transition.
  bb.events.on("thread.failed", ({ thread }) => {
    const transition = thread.failedTurn?.turnRequestId ?? "at:" + thread.updatedAt;
    captureThread("bb.thread.failed", thread, thread.id + ":" + transition, thread.updatedAt);
  });

  registerTaskEvents(bb, ledger, projects);

  registerWebhooks(bb, hooks, ledger, changed);

  const refresh = startSchedules(
    bb,
    () => ledger.schedules(),
    (schedule, instant) => {
      ledger.ingest(scheduleTick(schedule, instant), schedule.projectId);
    },
  );

  return { refresh };
}
