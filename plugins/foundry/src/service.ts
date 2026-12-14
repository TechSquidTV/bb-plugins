import { unmappedFields } from "./core/webhooks";
import { createResources } from "./resources";
import { exampleEvent, resolveOutputs } from "./core/outputs";
import { renderResolvedTask, validateTemplate } from "./core/template";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { z } from "zod";
import { searchCatalog, findEntry, type TemplatePin } from "./core/catalog";
import { TriggerError } from "./core/errors";
import type { Trigger } from "./core/model";
import { definition, eventType, sources, type Definition, type EventType } from "./core/sources";
import { describeSource } from "./core/variables";
import type { activityView, triggerStatus } from "./core/views";
import type { Grants, Ledger, TaskActions, WebhookStore } from "./ports";
import { allowsAgent, samePlan, type TaskPlan } from "./core/tasks";
import { nextRuns, type ScheduleSpec } from "./core/schedule";

/** Condition values as entered. An empty string clears an optional field when editing. */
export type ConfigInput = Record<string, string | undefined>;

export type Service = ReturnType<typeof createService>;

/**
 * Every management operation. The CLI and the management RPC are thin adapters over these,
 * so both validate, check revisions and report errors identically.
 */
export function createService(
  bb: BbPluginApi,
  ledger: Ledger,
  grants: Grants,
  hooks: WebhookStore,
  notifyPanels: () => void,
  tasks: TaskActions,
) {
  const db = bb.storage.database();
  const atomic = ledger.atomic;
  const atRevision = ledger.atRevision;

  function unavailable(webhookId?: string) {
    return webhookId ? unmappedFields(hooks.find(webhookId)?.settings.custom) : [];
  }

  function validatePlan(type: EventType, plan: TaskPlan, webhookId?: string) {
    if (plan.agent && !allowsAgent(type)) throw new TriggerError("agent_loop");
    validateTemplate(type, plan, unavailable(webhookId));
  }
  function parseType(type: string): EventType {
    const parsed = eventType.safeParse(type);
    if (!parsed.success) throw new TriggerError("unsupported_event_type");
    return parsed.data;
  }

  /** Validate conditions for a source. Schedules must also produce future runs. */
  function parseDefinition(type: EventType, config: ConfigInput): Definition {
    const values = Object.fromEntries(
      Object.entries(config).filter(([, value]) => value !== undefined && value !== ""),
    );
    const parsed = definition.safeParse({ type, config: values });
    if (!parsed.success)
      throw new TriggerError("invalid_config", {
        issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
      });
    if (parsed.data.type === "cron.tick") nextRuns(parsed.data.config, new Date());
    return parsed.data;
  }

  function grantTarget(project: string, ref: string, revision: number) {
    const trigger = atRevision(project, ref, revision);
    if (trigger.archived) throw new TriggerError("trigger_archived");
    return trigger;
  }

  function currentSubscriptions(trigger: Trigger) {
    return grants.subscriptions(trigger).filter(({ revision }) => revision === trigger.revision);
  }

  function proposed(trigger: Trigger, changes: ConfigInput): Definition {
    if (trigger.archived) throw new TriggerError("trigger_archived");
    return parseDefinition(trigger.type, { ...trigger.config, ...changes });
  }

  async function checkInstalled(pluginId: string, signal?: AbortSignal) {
    const { plugins } = await bb.sdk.plugins.list(signal ? { signal } : {});
    if (pluginId === bb.pluginId || !plugins.some((plugin) => plugin.id === pluginId)) {
      throw new TriggerError("recipient_not_installed");
    }
  }

  return {
    tasks,
    resources: createResources(db, ledger),
    feed: {
      pending: (projects: string[]) => ({ pending: ledger.awaitingReview(projects) }),
      list: (projects: string[], filter: Parameters<Ledger["feed"]>[1]) => ({
        paused: ledger.paused(),
        ...ledger.feed(projects, filter),
      }),
    },
    archive(project: string, ref: string, revision: number, archived: boolean) {
      return atomic(() => {
        const trigger = ledger.archive(project, ref, revision, archived);
        if (archived) tasks.cancel(trigger.id);
        return trigger;
      });
    },
    status: () => ({ paused: ledger.paused() }),
    pause(paused: boolean) {
      atomic(() => {
        if (paused) tasks.cancel();
        ledger.pause(paused);
      });
      return { paused: ledger.paused() };
    },
    sources: () => sources.map(({ type }) => describeSource(type)),
    describe: (type: string) => describeSource(parseType(type)),
    catalog: searchCatalog,
    nextRuns: (schedule: ScheduleSpec) => nextRuns(schedule, new Date()),
    hooks,

    /** Create a disabled draft from a type and conditions, or from a template with optional overrides. */
    async create(
      project: string,
      input: {
        webhookId?: string | undefined;
        name: string;
        displayName?: string | undefined;
        plan?: TaskPlan | null | undefined;
        type?: string | undefined;
        config?: ConfigInput;
        template?: TemplatePin | undefined;
      },
      idempotent: boolean,
    ) {
      const entry = input.template && findEntry(input.template);
      if (input.template && !entry) throw new TriggerError("template_changed");
      const type = entry?.type ?? parseType(input.type ?? "");
      if (entry && input.type !== undefined && input.type !== entry.type) throw new TriggerError("template_changed");
      const requested = parseDefinition(type, { ...entry?.defaults, ...input.config });
      const plan = input.plan ?? null;
      if (plan) validatePlan(type, plan, input.webhookId);
      await tasks.validate(project, plan);
      return atomic(() => {
        hooks.check(
          { projectId: project, type, config: requested.config, webhookId: input.webhookId },
          { automatic: plan?.mode === "automatic" },
        );
        const { trigger, existed } = ledger.create(project, input.name, requested, {
          webhookId: input.webhookId,
          idempotent,
          ...(input.displayName && { displayName: input.displayName }),
          ...(input.template && { template: input.template }),
        });
        if (existed) {
          if (!samePlan(tasks.planFor(trigger), plan)) throw new TriggerError("plan_conflict");
          return trigger;
        }
        return tasks.save(trigger, plan);
      });
    },
    previewEdit(
      project: string,
      ref: string,
      revision: number,
      changes: ConfigInput,
      plan?: TaskPlan | null,
      webhookId?: string,
    ) {
      const trigger = atRevision(project, ref, revision);
      const proposedConfig = proposed(trigger, changes).config;
      const nextPlan = plan === undefined ? tasks.planFor(trigger) : plan;
      hooks.check(
        { ...trigger, config: proposedConfig, webhookId: webhookId ?? trigger.webhookId },
        { automatic: nextPlan?.mode === "automatic" },
      );
      if (nextPlan) validatePlan(trigger.type, nextPlan, webhookId ?? trigger.webhookId);
      return {
        projectId: project,
        triggerId: trigger.id,
        revision,
        nextRevision: revision + 1,
        enabled: false,
        webhookId: webhookId ?? trigger.webhookId,
        config: { current: trigger.config, proposed: proposedConfig },
        subscriptions: currentSubscriptions(trigger),
        plan: nextPlan,
      };
    },
    /** Merge changes into the current conditions and save them as a new disabled revision. */
    async edit(
      project: string,
      ref: string,
      revision: number,
      changes: ConfigInput,
      seenGrants?: string[],
      plan?: TaskPlan | null,
      webhookId?: string,
    ) {
      const current = atRevision(project, ref, revision);
      const nextPlan = plan === undefined ? tasks.planFor(current) : plan;
      if (nextPlan) validatePlan(current.type, nextPlan, webhookId ?? current.webhookId);
      await tasks.validate(project, nextPlan);
      return atomic(() => {
        const trigger = atRevision(project, ref, revision);
        if (seenGrants) {
          const current = currentSubscriptions(trigger)
            .map(({ subscriptionId }) => subscriptionId)
            .sort();
          if (JSON.stringify(current) !== JSON.stringify([...seenGrants].sort()))
            throw new TriggerError("grants_changed");
        }
        const definition = proposed(trigger, changes);
        hooks.check(
          { ...trigger, config: definition.config, webhookId: webhookId ?? trigger.webhookId },
          { automatic: nextPlan?.mode === "automatic" },
        );
        const saved = tasks.save(ledger.edit(project, trigger.id, revision, definition, webhookId), nextPlan);
        tasks.cancel(trigger.id);
        return saved;
      });
    },
    setEnabled(
      project: string,
      ref: string,
      revision: number | undefined,
      enabled: boolean,
      confirmAutomatic = false,
      confirmAgent = false,
    ) {
      const trigger = revision === undefined ? ledger.get(project, ref) : atRevision(project, ref, revision);
      const plan = tasks.planFor(trigger);
      if (enabled && plan?.agent && !confirmAgent) throw new TriggerError("agent_confirmation");
      if (enabled && plan?.mode === "automatic" && !confirmAutomatic) throw new TriggerError("task_confirmation");
      return atomic(() => {
        if (enabled) hooks.check(trigger, { active: true, automatic: plan?.mode === "automatic" });
        const saved = ledger.enable(project, ref, trigger.revision, enabled);
        if (!enabled) tasks.cancel(trigger.id);
        return saved;
      });
    },
    show(project: string, ref: string) {
      const trigger = ledger.get(project, ref);
      const subscriptions = grants.subscriptions(trigger);
      return {
        trigger,
        plan: tasks.planFor(trigger),
        template: ledger.templateOrigin(trigger.id),
        subscriptions,
        paused: ledger.paused(),
        canDiscard: subscriptions.length === 0 && ledger.canDiscard(trigger),
        nextRuns: trigger.type === "cron.tick" && trigger.enabled ? nextRuns(trigger.config, new Date()) : null,
      };
    },
    list(
      projects: string[],
      search: string,
      status: z.infer<typeof triggerStatus>,
      limit: number,
      cursor?: string,
      type?: EventType,
    ) {
      const page = ledger.summaries(projects, search.trim().toLowerCase(), status, limit, cursor, type);
      const counts = grants.activeCounts(page.items);
      const modes = tasks.modes(page.items.map(({ id }) => id));
      return {
        ...page,
        paused: ledger.paused(),
        items: page.items.map((item) => ({
          ...item,
          ...modes.get(item.id),
          activeSubscriptions: counts.get(item.id) ?? 0,
        })),
      };
    },
    discard(project: string, ref: string, revision: number) {
      return atomic(() => {
        const trigger = atRevision(project, ref, revision);
        if (grants.hasSubscriptions(project, trigger.id)) throw new TriggerError("trigger_in_use");
        ledger.discard(project, trigger.id, revision);
        return { discarded: trigger.id };
      });
    },
    /** Preview a sample or retained event. Records nothing and advances no cursor. */
    test(project: string, ref: string, revision: number | undefined, eventId?: string) {
      const trigger = revision === undefined ? ledger.get(project, ref) : atRevision(project, ref, revision);
      const unmapped = unavailable(trigger.webhookId);
      const { event, ...decision } = ledger.test(project, trigger.id, eventId, unmapped);
      const plan = tasks.planFor(trigger);
      const instant = () =>
        trigger.type === "cron.tick"
          ? (nextRuns(trigger.config, new Date())[0] ?? new Date().toISOString())
          : new Date().toISOString();
      const input = event ?? exampleEvent(trigger, instant(), trigger.id, unmapped);
      const outputs = resolveOutputs(trigger, input);
      const generated = plan && renderResolvedTask(plan, outputs);
      const affectedSubscriptions = decision.wouldFire
        ? currentSubscriptions(trigger).filter(({ state }) => state === "active")
        : [];
      return {
        ...decision,
        outputs,
        ...(generated ? { generated } : plan && { generationError: "empty_title" as const }),
        triggerId: trigger.id,
        revision: trigger.revision,
        affectedSubscriptions,
      };
    },
    activity(
      project: string,
      ref: string,
      view: z.infer<typeof activityView>,
      limit: number,
      cursor?: string,
      includePlanMode = false,
    ) {
      const trigger = ledger.get(project, ref);
      const page = ledger.activity(project, trigger.id, view, limit, cursor);
      return { ...page, items: tasks.withReceipts(trigger.id, page.items, includePlanMode) };
    },
    inspect: (project: string, ref: string, eventId: string) => ledger.inspect(project, ref, eventId),
    events: (project: string, ref: string, limit: number, cursor?: string) =>
      ledger.events(project, ref, limit, cursor),
    async previewGrant(project: string, ref: string, revision: number, pluginId: string, signal?: AbortSignal) {
      await checkInstalled(pluginId, signal);
      return grants.preview(grantTarget(project, ref, revision), pluginId);
    },
    async grant(project: string, ref: string, revision: number, pluginId: string, signal?: AbortSignal) {
      await checkInstalled(pluginId, signal);
      const subscription = atomic(() => grants.confirm(grantTarget(project, ref, revision), pluginId));
      notifyPanels();
      return subscription;
    },
    revoke(project: string, subscriptionId: string, ref?: string) {
      grants.revoke(project, subscriptionId, ref === undefined ? undefined : ledger.get(project, ref).id);
      notifyPanels();
      return { subscriptionId, state: "revoked" as const };
    },
  };
}
