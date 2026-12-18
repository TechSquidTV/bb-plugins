/**
 * bb-plugin-sentry-traces: sends agent traces from bb threads to Sentry Agent
 * Monitoring over Sentry's direct OTLP endpoint.
 *
 * Nothing leaves the machine until a DSN is set and `enabled` is turned on.
 * Message content is a second, separate opt-in (`captureContent`). There is no
 * Sentry SDK here and no global instrumentation: plugin code shares bb's
 * server process, so this only builds OTLP/JSON and posts it with `fetch`.
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { CLI_NAME, registerCli } from "./cli";
import { registerDashboardRpc } from "./dashboard-rpc";
import { Exporter } from "./export/exporter";
import { sends } from "./export/settings";
import { type ExportSettings } from "./export/types";
import { registerProviderRpc } from "./integrations/providers/rpc";
import { projectIds } from "./projects";
import { parseDsn, type Fetch } from "./sentry";
import { SETTINGS } from "./settings";
import { toThreadInfo } from "./thread";

/** How often failed exports are retried and ended traces and workflow runs are sent. */
const TICK_MS = 60_000;

export interface PluginOptions {
  /** Test seams. */
  fetch?: Fetch;
  now?: () => number;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

export function createPlugin(options: PluginOptions = {}) {
  return async function plugin(bb: BbPluginApi) {
    const settings = bb.settings.define(SETTINGS);

    const readSettings = async (): Promise<ExportSettings> => {
      const values = await settings.get();
      return {
        dsn: typeof values["dsn"] === "string" ? values["dsn"] : undefined,
        enabled: values["enabled"],
        captureContent: values["captureContent"],
        environment: values["environment"],
        commandPrograms: values["commandPrograms"],
        excludedProjects: values["excludedProjects"],
        modelIds: values["modelIds"],
      };
    };

    // bb clears this notice only when the plugin loads again, so it says how.
    // Export itself reads the settings each time and needs no reload.
    const checkDsn = (raw: string | undefined) => {
      const dsn = parseDsn(raw);
      if (dsn.ok) return;
      bb.status.needsConfiguration(
        `${dsn.reason} Set one with \`bb plugin config ${CLI_NAME} set dsn <dsn>\`, ` +
          `turn export on with \`bb plugin config ${CLI_NAME} set enabled true\`, ` +
          `then run \`bb plugin reload ${bb.pluginId}\` to clear this notice.`,
      );
    };
    checkDsn((await readSettings()).dsn);

    const exporter = new Exporter({ ...options, bb, settings: readSettings });
    // Waits a few seconds for an export still running to save what it sent.
    bb.onDispose(() => exporter.dispose());

    // Trace providers push where their threads belong and what their traces
    // hold; the export reads what they stored.
    registerProviderRpc(bb, {
      store: exporter.providers,
      tracked: (provider, traceKey) => exporter.tracksTrace(provider, traceKey),
      sending: async () => {
        const values = await readSettings();
        return { sending: sends(values), captureContent: values.captureContent };
      },
    });

    // The tip card in bb's UI offers the Sentry dashboard once traces arrive.
    registerDashboardRpc(bb, { turnsSent: async () => (await exporter.stats()).turnsSent });

    settings.onChange((next, previous) => {
      if (next["dsn"] !== previous["dsn"]) checkDsn(typeof next["dsn"] === "string" ? next["dsn"] : undefined);
      // Turned on, or given a DSN, after it could not send: what finishes
      // from now on is sent, not what finished in between. Loading the
      // plugin, as at a restart, is not turning it on.
      if (sends(next) && !sends(previous)) void exporter.noteSendingOn();
      // A project sent again sends what finishes from now on, the same way.
      const kept = new Set(projectIds(next["excludedProjects"]));
      if (projectIds(previous["excludedProjects"]).some((id) => !kept.has(id))) void exporter.noteIncluded();
    });

    // A turn that just finished, or a thread that just failed: send what is new.
    // Handlers return at once and never throw; the export reports its own failures.
    for (const event of ["thread.idle", "thread.failed"] as const) {
      bb.events.on(event, ({ thread }) => {
        void exporter.enqueue(toThreadInfo(thread));
      });
    }
    bb.events.on("thread.active", ({ thread }) => {
      void exporter.noteActive(toThreadInfo(thread));
    });
    bb.events.on("thread.deleted", ({ thread }) => {
      void exporter.forget(thread.id);
    });

    bb.background.service("export-retry", {
      async start(signal) {
        // The first pass runs at load, picking up retries left by a restart.
        while (!signal.aborted) {
          await exporter.tick();
          await sleep(TICK_MS, signal);
        }
      },
    });

    registerCli(bb, {
      ...options,
      exporter,
      settings: readSettings,
      organization: async () => (await settings.get())["organization"],
    });
  };
}

export default createPlugin();
