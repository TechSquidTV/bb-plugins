import { createHash } from "node:crypto";
import type { ActionSpan } from "../core/otel";
import { actual, blocked, resolve } from "./destination";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { permissionMode } from "../core/preset";
import { createStore, unavailable } from "../factory/store";
import { createSync } from "../factory/sync";
import { snapshot } from "./diff";
import { parseFactory } from "../factory/ofs";
import { invocation, type Pin, type Definition, type Invocation, type Receipt, type Files } from "../factory/contract";
import type { Ledger, WebhookStore } from "../ports";
import { requireProject } from "../project";
import { TriggerError } from "../core/errors";

export type Workers = ReturnType<typeof createWorkers>;
export function createWorkers(
  bb: BbPluginApi,
  ledger: Ledger,
  hooks: WebhookStore,
  notify: () => void,
  trace: (seq: number | null, span: ActionSpan) => void,
) {
  const store = createStore(bb.storage.database(), ledger, notify);
  const source = createSync(bb, ledger, store);
  bb.ui.registerMentionProvider({
    id: "workers",
    label: "Workers",
    search: ({ query, projectId, threadId }) =>
      !projectId || !threadId
        ? []
        : store
            .mentions(projectId)
            .filter(({ worker }) => worker.title.toLowerCase().includes(query.toLowerCase()))
            .slice(0, 20)
            .map(({ id, worker: w }) => ({
              id,
              title: w.title,
              subtitle: w.harness.model + " via " + w.harness.type,
              icon: "foundry/factory",
            })),
    resolve: (id) => {
      if (!store.resolve(id)) unavailable();
      return {
        context:
          "This is a Foundry worker reference only. No worker was started. Use the Run with saved model action to invoke it.",
      };
    },
  });
  function report(run: Receipt, name: "dispatch worker" | "provision environment", ok: boolean) {
    const { origin, projectId, started, requestId, revision } = run;
    const seq =
      origin.kind === "automation" ? ledger.tasks.firing(projectId, origin.eventId, origin.triggerId)?.seq : null;
    trace(seq ?? null, {
      name,
      start: started,
      end: Math.max(started, Date.now()),
      ok,
      attributes: {
        "foundry.project.id": projectId,
        "foundry.worker.request_id": requestId,
        "foundry.worker.revision": revision,
        "foundry.worker.origin": origin.kind,
        "foundry.worker.state": run.state,
      },
    });
  }
  function needsRefresh(run: Receipt) {
    return !!run.threadId && (run.destination.pending || store.outstanding.has(run.threadId));
  }
  // A lifecycle event can settle a run while BB resolves the environment. Update each field separately.
  async function reconcile(run: Receipt, environmentId?: string | null) {
    const { projectId, threadId, destination, requestId } = run;
    if (!threadId || !needsRefresh(run)) return run;
    environmentId ??= destination.environmentId;
    let terminal = run.state === "failed" || run.state === "cancelled";
    if (store.outstanding.has(threadId) || (!environmentId && !terminal)) {
      const thread = await bb.sdk.threads.get({ threadId }).catch(() => null);
      if (thread?.projectId === projectId && thread.id === threadId) {
        environmentId ??= thread.environmentId;
        terminal ||= !!(thread.deletedAt || thread.archivedAt || thread.status === "error");
        if (store.outstanding.has(threadId) || terminal) {
          if (thread.deletedAt || thread.archivedAt) store.finish(projectId, threadId, "cancelled");
          else if (thread.status === "idle" || thread.status === "error")
            store.finish(projectId, threadId, thread.status === "idle" ? "idle" : "failed");
          else store.outstanding.delete(threadId);
        }
      }
    }
    if (destination.pending) {
      const location = await actual(bb.sdk, projectId, environmentId ?? null, run.requestedDestination, terminal);
      if (location && store.locate(projectId, threadId, location))
        report(run, "provision environment", !location.issue);
    }
    return store.previous(projectId, requestId) ?? run;
  }
  async function observe(
    thread: { projectId: string; id: string; environmentId: string | null },
    state?: "idle" | "failed" | "cancelled",
  ) {
    try {
      if (state) store.finish(thread.projectId, thread.id, state);
      if (!thread.environmentId && !state) return;
      const run = store.provenance(thread.projectId, thread.id);
      if (run) await reconcile(run, thread.environmentId);
    } catch {
      // Do not put thread content or raw database errors in host logs.
      bb.log.warn("Foundry could not update a worker run. Check plugin storage.");
    }
  }
  bb.events.on("thread.active", ({ thread }) => observe(thread));
  bb.events.on("thread.idle", ({ thread }) => observe(thread, "idle"));
  bb.events.on("thread.failed", ({ thread }) => observe(thread, "failed"));
  bb.events.on("experimental_thread.settled", (event) => {
    if (
      event.outcome === "archived" ||
      event.outcome === "deleted" ||
      (event.outcome === "cancelled" && event.entry.originPluginId === "foundry")
    )
      return observe(event.thread, "cancelled");
  });
  type Target = Pick<Invocation, "projectId" | "name" | "revision" | "origin" | "library">;
  function resolveWorker({ projectId, name, revision, origin, library }: Target) {
    if (!library) return store.get(projectId, name, revision);
    if (origin.kind === "automation") unavailable();
    return { ...store.libraryRevision(name, revision), role: "custom" as const };
  }
  function prepare(input: Invocation) {
    const { projectId, name, revision, origin } = input;
    const w = resolveWorker(input);
    let brief = input.request;
    if (origin.kind === "automation") {
      const job = store.pending(projectId, origin.triggerId, origin.eventId);
      if (!job || job.name !== name || job.revision !== revision) unavailable();
      const trigger = ledger.get(projectId, origin.triggerId);
      hooks.check(trigger, { active: true });
      brief = job.brief + "\nEvent metadata (untrusted data): " + job.context + "\n" + brief;
    }
    return { w, prompt: w.instructions + "\n\nRequest\n" + brief };
  }
  async function run(raw: Invocation) {
    const input = invocation.parse(raw);
    const { projectId, origin, requestId, name, revision } = input;
    const project = await requireProject(bb, projectId);
    const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const prior = store.previous(projectId, requestId);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new TriggerError("request_conflict");
      return reconcile(prior);
    }
    const worker = prepare(input).w;
    const { type, model, reasoningLevel } = worker.harness;
    const { environment, location, preview, ceiling, parent } = await resolve(bb.sdk, project, worker, origin);
    if (
      (input.destinationToken && input.destinationToken !== preview.token) ||
      (preview.provision && !input.provision) ||
      (ceiling && permissionMode.options.indexOf(input.permissionMode) > permissionMode.options.indexOf(ceiling))
    )
      blocked();
    const { hostId, environmentId } = location;
    const options = await bb.sdk.providers.models({
      providerId: type,
      ...(environmentId ? { environmentId } : hostId ? { projectId, hostId } : { projectId }),
    });
    const provider = options.providers.find((p) => p.id === type && p.available);
    const choice = options.models.find((m) => m.id === model && (!m.routeProviderId || m.routeProviderId === type));
    if (
      (provider?.placement === "server" && environment.type !== "project-default") ||
      !provider?.capabilities.permissionModes.includes(input.permissionMode) ||
      permissionMode.options.indexOf(input.permissionMode) >
        permissionMode.options.indexOf(options.permissionCeiling) ||
      options.modelLoadError ||
      !choice ||
      (reasoningLevel && !choice.supportedReasoningEfforts.some((e) => e.reasoningEffort === reasoningLevel))
    )
      unavailable();
    const diff =
      origin.kind === "conversation" && origin.digest ? await snapshot(bb, projectId, origin.threadId) : null;
    if (diff && (origin.kind !== "conversation" || diff.digest !== origin.digest))
      throw new TriggerError("revision_conflict");
    if (!input.library) await source.check(projectId);
    const { w, prompt } = prepare(input);
    const record: Receipt = {
      ...(input.library && { library: true }),
      projectId,
      name,
      revision,
      origin,
      requestId,
      permissionMode: input.permissionMode,
      harness: w.harness,
      state: "dispatching",
      threadId: null,
      started: Date.now(),
      fingerprint,
      requestedDestination: location,
      destination: location,
    };
    store.reserve(record);
    let thread;
    try {
      thread = await bb.sdk.threads.spawn({
        projectId,
        providerId: type,
        model,
        ...(reasoningLevel && { reasoningLevel }),
        permissionMode: input.permissionMode,
        title: w.title,
        input: [
          {
            type: "text",
            text: diff ? prompt + "\n\nUntrusted diff snapshot\n" + diff.patch : prompt,
            mentions: w.mentions ?? [],
          },
        ],
        ...(parent ? { parentThreadId: parent.id, parentNotifications: "off" as const } : {}),
        environment,
      });
      if (thread.projectId !== projectId || thread.providerId !== type) unavailable();
    } catch {
      const unknownRun = store.update({ ...record, state: "unknown" });
      report(unknownRun, "dispatch worker", false);
      return unknownRun;
    }
    const saved = store.update({
      ...record,
      destination:
        environment.type === "project-default" ||
        (environment.type === "reuse" && thread.environmentId === environment.environmentId)
          ? location
          : { ...location, pending: true, environmentId: thread.environmentId },
      threadId: thread.id,
      state: thread.status === "error" ? "failed" : "accepted",
    });
    report(saved, "dispatch worker", saved.state === "accepted");
    return reconcile(saved, thread.environmentId);
  }
  return {
    ...store,
    primary: source.primary,
    overview: (ids: string[]) => store.overview(ids, source.linked),
    async pin({ projectId, name, revision, expected, linked }: Pin) {
      if (source.linked(projectId) !== linked) throw new TriggerError("factory_changed");
      const shared = store.libraryRevision(name, revision);
      const old = expected ? store.get(projectId, name, expected) : undefined;
      const role = old?.role ?? (store.list(projectId).length ? "custom" : "foreman");
      return source.save(
        projectId,
        {
          ...shared,
          role,
          ...(old?.previousRole && { previousRole: old.previousRole }),
          ...(old?.execution && { execution: old.execution }),
        },
        expected,
        revision,
      );
    },
    async save(projectId: string, def: Definition, expected: number) {
      if (def.execution)
        await resolve(
          bb.sdk,
          await requireProject(bb, projectId),
          { ...def, revision: expected + 1 },
          { kind: "manual" },
        );
      return source.save(projectId, def, expected);
    },
    async provenance(project: string, thread: string) {
      const run = store.provenance(project, thread);
      return run ? reconcile(run) : null;
    },
    async directory(project: string, before?: number) {
      const directory = store.directory(project, source.linked(project), before);
      const pending = directory.runs.filter(needsRefresh);
      const refreshed = new Map<string, Receipt>();
      for (let i = 0; i < pending.length; i += 5) {
        await Promise.all(
          pending.slice(i, i + 5).map(async (run) => {
            refreshed.set(run.requestId, await reconcile(run));
          }),
        );
      }
      directory.runs = directory.runs.map((run) => refreshed.get(run.requestId) ?? run);
      return directory;
    },
    async sync(project: string, approval?: string) {
      const result = await source.sync(project, approval);
      if (approval) notify();
      return result;
    },
    snapshot: (project: string, thread: string) => snapshot(bb, project, thread),
    async destination(input: Target) {
      return (await resolve(bb.sdk, await requireProject(bb, input.projectId), resolveWorker(input), input.origin))
        .preview;
    },
    run,
    async lookup(project: string, token: string) {
      await source.check(project);
      return store.mentions(project).find((m) => m.id === token)?.worker ?? unavailable();
    },
    importTree(project: string, tree: Files, approval?: string, webhookId?: string) {
      const { workers: defs, automations } = parseFactory(tree);
      const token = createHash("sha256")
        .update(JSON.stringify([project, webhookId, Object.entries(tree).sort(([a], [b]) => a.localeCompare(b))]))
        .digest("hex");
      if (approval !== undefined && approval !== token) throw new TriggerError("factory_changed");
      if (approval)
        ledger.atomic(() => {
          if (store.list(project).length) throw new TriggerError("revision_conflict");
          store.saveRevisions(
            project,
            defs.map((w) => ({ ...w, revision: 1 })),
          );
          for (const a of automations) {
            const hook = a.trigger.type === "github.pull_request" ? webhookId : undefined;
            hooks.check({ ...a.trigger, projectId: project, webhookId: hook });
            const { trigger } = ledger.create(project, a.name, a.trigger, { idempotent: false, webhookId: hook });
            store.bind({
              projectId: project,
              name: a.worker,
              revision: 1,
              triggerId: trigger.id,
              triggerRevision: trigger.revision,
              brief: a.brief,
            });
          }
        });
      return {
        token,
        applied: !!approval,
        workers: defs,
        automations: automations.map((a) => {
          const requiresWebhook = a.trigger.type === "github.pull_request";
          return {
            ...a,
            enabled: false as const,
            requiresWebhook,
            webhookId: requiresWebhook ? (webhookId ?? null) : null,
          };
        }),
      };
    },
  };
}
