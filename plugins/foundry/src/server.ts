import { createWorkers } from "./execution/workers";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { createWebhookStore } from "./webhooks/store";
import { registerCli } from "./cli";
import { createLedger } from "./ledger";
import { createOtel } from "./otel";
import { registerManagement } from "./management";
import { createTaskActions } from "./tasks/actions";
import { createService } from "./service";
import { registerSources } from "./sources";
import { registerReader } from "./reader";
import { createSentry, type SentryRun } from "./sentry";

/** `sentry` replaces the Sentry CLI runner in tests. The host passes only `bb`. */
export default function foundry(bb: BbPluginApi, options: { sentry?: SentryRun } = {}): void {
  let queued = false;
  function notifyPanels() {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      publish();
    });
  }
  function publish() {
    try {
      bb.realtime.publish("changed", null);
    } catch {
      // The transaction committed. A failed UI notification must not fail delivery.
      bb.log.warn("Foundry could not notify open panels. Refresh to see recent changes.");
    }
  }
  const ledger = createLedger(bb.storage.database(), (schedules) => {
    if (schedules) sources.refresh();
    otel.firings();
    tasks.wake();
    notifyPanels();
  });
  const otel = createOtel(bb, ledger.traces);
  const hooks = createWebhookStore(bb, ledger, (id) => tasks.cancel(id), notifyPanels);
  const tasks = createTaskActions(bb, ledger, notifyPanels, (seq, span) => otel.action(seq, span), hooks);
  const sources = registerSources(bb, ledger, tasks.projects, hooks, notifyPanels);
  const grants = registerReader(bb, ledger);
  const service = createService(bb, ledger, grants, hooks, notifyPanels, tasks);
  const sentry = createSentry(bb, hooks, service.resources, options.sentry);
  const workers = createWorkers(bb, ledger, hooks, notifyPanels, otel.action);
  registerCli(bb, service, sentry, workers);
  registerManagement(bb, service, sentry, workers);
}
