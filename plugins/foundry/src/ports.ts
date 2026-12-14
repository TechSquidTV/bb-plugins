import type { z } from "zod";
import { cursorExpired } from "./contract";
import type { TemplatePin } from "./core/catalog";
import type { Decision } from "./core/match";
import type { Firing, Trigger } from "./core/model";
import type { FiringFacts } from "./core/otel";
import type { Preset } from "./core/preset";
import type { Schedule } from "./core/schedule";
import type { ConfigValues, Definition, EventType, Occurrence, TriggerEvent } from "./core/sources";
import type { TaskChoice, TaskPlan, TaskReceipt, tracker } from "./core/tasks";
import type {
  TaskSummary,
  ActivityItem,
  Evidence,
  FeedCounts,
  FeedFilter,
  FeedItem,
  GrantPreview,
  Page,
  activityView,
  retainedEvent,
  Subscription,
  triggerStatus,
} from "./core/views";
import type { Delivery, Hook, StoredHook, Unmapped } from "./core/webhooks";
import type { ManagementInput, ManagementOutput, TaskOperation } from "./management-contract";

/** A read before the oldest retained firing. Carries the recovery positions. */
export class RetentionGap extends Error {
  constructor(
    readonly oldest: number,
    readonly tail: number,
  ) {
    super(cursorExpired);
  }
}

export interface Ledger {
  /** Run work in one transaction. Change notifications fire once, after the outermost commit. */
  atomic<T>(this: void, work: () => T): T;
  paused(): boolean;
  pause(value: boolean): void;
  create(
    project: string,
    name: string,
    definition: Definition,
    options: { webhookId?: string | undefined; idempotent: boolean; displayName?: string; template?: TemplatePin },
  ): { trigger: Trigger; existed: boolean };
  edit(project: string, ref: string, revision: number, definition: Definition, webhookId?: string): Trigger;
  archive(project: string, ref: string, revision: number, archived: boolean): Trigger;
  enable(project: string, ref: string, revision: number, enabled: boolean): Trigger;
  get(project: string, ref: string): Trigger;
  /** Every trigger of these types in a project, including archived ones, by name. */
  ofTypes(project: string, types: readonly EventType[]): Trigger[];
  /** Every trigger whose current revision is bound to this webhook, including archived ones. */
  bindings(webhookId: string): Trigger[];
  /** Disable bound triggers the webhook no longer allows. Returns the IDs of every refused trigger. */
  disableBound(webhookId: string, allowed: (trigger: Trigger) => boolean): string[];
  /** The trigger at exactly this revision, or `revision_conflict`. */
  atRevision(this: void, project: string, ref: string, revision: number): Trigger;
  templateOrigin(triggerId: string): TemplatePin | null;
  summaries(
    projects: string[],
    search: string,
    status: z.infer<typeof triggerStatus>,
    limit: number,
    cursor?: string,
    type?: EventType,
  ): Page<Trigger & { lastFiredAt: string | null }> & { projectEmpty: boolean };
  /** Retained firings of current, enabled revisions that wait for a person to review their task. */
  awaitingReview(projects: string[]): number;
  feed(
    projects: string[],
    filter: FeedFilter & { limit: number; cursor?: string | undefined },
  ): Page<FeedItem> & FeedCounts;
  canDiscard(trigger: Trigger): boolean;
  discard(project: string, ref: string, revision: number): void;
  activity(
    project: string,
    ref: string,
    view: z.infer<typeof activityView>,
    limit: number,
    cursor?: string,
  ): Page<ActivityItem>;
  inspect(project: string, ref: string, eventId: string): Evidence;
  events(project: string, ref: string, limit: number, cursor?: string): Page<z.infer<typeof retainedEvent>>;
  ingest(
    this: void,
    occurrence: Occurrence,
    destination: string | { webhookId: string; projects: string[] },
  ): { matches: number; duplicate: boolean };
  schedules(): Schedule[];
  test(
    project: string,
    ref: string,
    eventId?: string,
    unmapped?: Unmapped,
  ): Decision & { event: TriggerEvent | undefined };
  tail(): number;
  page(
    triggerId: string,
    revision: number,
    after: number,
    limit: number,
  ): { items: Firing[]; next: number; hasMore: boolean };
  /** Task plans and receipts. Run multi-step changes inside `atomic`. */
  tasks: TaskRecords;
  /** Firing facts and saved span contexts for OpenTelemetry. */
  traces: TraceRecords;
}

/** A firing position and the task receipt recorded for it, if any. */
type FiringReceipt = { seq: number; queued: boolean; receipt: TaskReceipt | null };
/** A queued automatic action, by firing. */
type QueuedAction = { seq: number; projectId: string; eventId: string; triggerId: string; revision: number };

export interface TaskRecords {
  /** The plan saved with this revision, if any. */
  plan(triggerId: string, revision: number): TaskPlan | null;
  savePlan(triggerId: string, revision: number, plan: TaskPlan): void;
  /** The plan mode of each trigger's current revision that has a plan. */
  modes(triggerIds: string[]): Map<string, TaskSummary>;
  /** The receipt and plan mode of each listed event that fired this trigger. */
  receipts(triggerId: string, eventIds: string[]): Map<string, { receipt: TaskReceipt | null; summary: TaskSummary }>;
  /** The firing of this trigger for a retained event in its project. */
  firing(projectId: string, eventId: string, triggerId: string): FiringReceipt | undefined;
  /** Replace the receipt of a firing. It is no longer queued. */
  write(seq: number, receipt: TaskReceipt): void;
  /** The oldest queued automatic action. */
  next(): QueuedAction | undefined;
  /** Replace queued receipts of one trigger, or of every trigger, with this one. */
  cancel(receipt: TaskReceipt, triggerId?: string | null): void;
  /** Replace a receipt only while it is still queued. */
  cancelOne(seq: number, receipt: TaskReceipt): void;
  /** After a restart, mark every write that may have been sent as uncertain. */
  markUncertain(): void;
  /** Count one automatic action against the hourly limits, or name the limit it would exceed. */
  reserveBudget(triggerId: string, limits: { installation: number; trigger: number }): TaskReceipt["limit"];
}

type SpanContext = { traceId: string; spanId: string; traceFlags: number };

export interface TraceRecords {
  /** The latest firing position, or 0. */
  lastFiring(): number;
  /** Firings after a position, oldest first, with what a span reports. */
  firingsAfter(after: number, limit: number): (FiringFacts & { firingSeq: number })[];
  saveContext(firingSeq: number, context: SpanContext): void;
  context(firingSeq: number): SpanContext | undefined;
}

/** Subscriptions, and the grant that creates each one. A grant only permits reads. */
export interface Grants {
  preview(trigger: Trigger, pluginId: string): GrantPreview;
  confirm(trigger: Trigger, pluginId: string): Subscription;
  revoke(project: string, subscriptionId: string, triggerId?: string): void;
  subscriptions(trigger: Trigger): Subscription[];
  activeCounts(triggers: Pick<Trigger, "id" | "projectId" | "revision" | "enabled">[]): Map<string, number>;
  hasSubscriptions(project: string, triggerId: string): boolean;
}

type WebhookTarget = ManagementOutput<"webhooks.save">;

/** A trigger's source, conditions and webhook, as saved or proposed. */
type WebhookBinding = {
  projectId: string;
  type: EventType;
  config: ConfigValues;
  webhookId?: string | undefined;
};
type CheckOptions = {
  /** Also require the webhook to be enabled with a credential, as activation does. */
  active?: boolean;
  /** Also require a signed webhook, as automatic task creation does. */
  automatic?: boolean;
};

/** Webhook settings, credentials and delivery history. */
export interface WebhookStore {
  find(id: string): StoredHook | undefined;
  /** The previous signing key while a rotation overlap lasts. */
  previousKey(id: string): string | undefined;
  secret(hook: StoredHook): string | undefined;
  /** Create or update a webhook. A new webhook may take a caller-chosen ID, so its URL is known before its secret. */
  save(input: ManagementInput<"webhooks.save">, options?: { id?: string }): WebhookTarget;
  list(this: void): Hook[];
  /** The list with public URLs when a valid gateway origin is configured. */
  directory(this: void): Promise<Hook[]>;
  /** The public URL a webhook with this ID would have, when a valid gateway origin is configured. */
  origin(): Promise<string | undefined>;
  publicUrl(id: string, initialOrigin?: string): Promise<string | undefined>;
  refuse(id: string): void;
  enable(target: ManagementInput<"webhooks.enable">): WebhookTarget;
  remove(target: ManagementInput<"webhooks.remove">): boolean;
  record(id: string, result: Delivery): void;
  /** Refuse a trigger the webhook does not allow. */
  check(trigger: WebhookBinding, options?: CheckOptions): void;
}

/** Task plans, receipts and the actions that create or dispatch tasks for firings. */
export interface TaskActions {
  /** Cancel unsent automatic work for one trigger, or for every trigger. */
  cancel(triggerId?: string | null): void;
  wake(): void;
  projects(this: void, projectId: string): Promise<z.infer<typeof tracker>[]>;
  search(input: ManagementInput<"tasks.search">): Promise<{ items: TaskChoice[]; nextCursor: string | null }>;
  presets(this: void): Promise<Preset[]>;
  dispatch(input: ManagementInput<"tasks.dispatch">): Promise<TaskReceipt>;
  dismiss(input: TaskOperation): TaskReceipt;
  create(input: ManagementInput<"tasks.create">): Promise<TaskReceipt>;
  planFor(trigger: Trigger): TaskPlan | null;
  validate(projectId: string, plan: TaskPlan | null): Promise<void>;
  save(trigger: Trigger, plan: TaskPlan | null): Trigger;
  modes(ids: string[]): Map<string, TaskSummary>;
  withReceipts(triggerId: string, items: ActivityItem[], includePlanMode: boolean): ActivityItem[];
}
