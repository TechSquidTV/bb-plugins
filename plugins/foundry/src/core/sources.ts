import { z } from "zod";
import { decimalId, id, positiveId, printable, timestamp, variants } from "./schema";
import { taskStatus } from "./tasks";

/** A field a trigger can set. Each one is an equality condition on the same field in event data. */
export type ConfigField = { label: string; hint: string };

const threadScope = z.enum(["child", "root"]);
const githubAction = z.enum(["opened", "triaged"]);
export const sentryAction = z.enum(["created", "resolved"]);

/** How an external source reaches Foundry. Internal sources have none. */
type WebhookSpec = {
  /** The webhook provider that signs deliveries for this source. */
  provider: "github" | "sentry" | "custom";
  /** The saved resource list this source uses. Sources that share a list name the same one. */
  directory: string;
  /** The config fields that identify one resource, such as a repository. They also decide its route. */
  resource: z.ZodObject;
};

export const eventSubject = id;
const envelope = {
  id,
  projectId: id,
  schemaVersion: z.literal(1),
  subject: eventSubject,
  occurredAt: timestamp,
};

function scopeSchema<T extends string, W extends WebhookSpec>(type: T, webhook: W) {
  const config: W["resource"] = webhook.resource;
  return z.strictObject({ projectId: id, type: z.literal(type), config });
}

function source<
  const Type extends string,
  const Icon extends string,
  Config extends z.ZodObject,
  Data extends z.ZodObject,
  const Webhook extends WebhookSpec | undefined = undefined,
>(definition: {
  type: Type;
  title: string;
  icon: Icon;
  /** Position in pickers and the catalog. External sources come first, then schedules, then BB events. */
  rank: number;
  /** How events reach this source, shown by describe and the UI. */
  delivery: string;
  /** What an event's subject identifies. */
  subject: string;
  config: Config;
  data: Data;
  fields: { [Key in keyof Config["shape"]]: ConfigField };
  sample: z.infer<Data>;
  /**
   * Groups triggers that can receive the same event. Called with a trigger's config and ID,
   * and with an event's data and subject. Both must agree for the event to reach the trigger.
   */
  route: (values: Partial<Record<keyof Config["shape"], ConfigValues[string]>>, owner: string) => string;
  webhook: Webhook;
}) {
  // Build variants here while Type, Config and Data still describe one source.
  const type = z.literal(definition.type);
  const conditions = { type, config: definition.config };
  return {
    ...definition,
    eventSchema: z.strictObject({ ...envelope, type, data: definition.data }),
    conditions: z.strictObject(conditions),
    triggerSchema: <B extends z.ZodRawShape>(base: B) => z.strictObject({ ...base, ...conditions }),
    scopeSchema: definition.webhook && scopeSchema(definition.type, definition.webhook),
  };
}

const threadConfig = z.strictObject({ scope: threadScope.optional(), providerId: id.optional() });
const threadData = z.strictObject({ scope: threadScope, providerId: id });
const threadFields = {
  scope: { label: "Thread scope", hint: "child or root. Omit to match both." },
  providerId: { label: "Provider ID", hint: "Exact agent provider, such as codex. Omit to match any." },
};

const thread = source({
  type: "bb.thread.created",
  rank: 6,
  title: "Thread created",
  icon: "bb",
  webhook: undefined,
  delivery: "BB thread lifecycle callback in this project.",
  subject: "Thread ID",
  config: threadConfig,
  data: threadData,
  fields: threadFields,
  sample: { scope: "root", providerId: "codex" },
  route: () => "bb.thread.created",
});

const githubConfig = z.strictObject({
  repositoryId: positiveId,
  action: githubAction,
  authorId: positiveId.optional(),
});
const github = source({
  type: "github.issue",
  rank: 0,
  title: "GitHub issue",
  icon: "github",
  delivery: "Signed GitHub repository webhook (Issues events).",
  subject: "GitHub issue ID",
  config: githubConfig,
  data: githubConfig.extend({ authorId: positiveId, issueNumber: z.int().positive().describe("Issue number") }),
  fields: {
    repositoryId: { label: "Repository ID", hint: "Numeric GitHub repository ID." },
    action: { label: "Action", hint: "opened, or triaged when an open issue has both bug and triaged labels." },
    authorId: { label: "Issue author ID", hint: "Numeric GitHub user ID. Omit to match any author." },
  },
  sample: { repositoryId: "1", action: "opened", authorId: "1", issueNumber: 1 },
  route: ({ repositoryId }) => "github.issue:" + repositoryId,
  webhook: { provider: "github", directory: "github.issue", resource: githubConfig.pick({ repositoryId: true }) },
});

const pullConfig = githubConfig.extend({ action: z.enum(["opened", "closed", "merged"]) });
const pull = source({
  type: "github.pull_request",
  rank: 1,
  title: "GitHub pull request",
  icon: "github",
  delivery: "Signed GitHub repository webhook (Pull requests events).",
  subject: "GitHub pull request ID",
  config: pullConfig,
  data: pullConfig.extend({
    authorId: positiveId,
    pullRequestNumber: z.int().positive().describe("Pull request number"),
  }),
  fields: {
    repositoryId: github.fields.repositoryId,
    action: { label: "Action", hint: "Opened, closed without merging, or merged." },
    authorId: { label: "Pull request author ID", hint: github.fields.authorId.hint },
  },
  sample: { repositoryId: "1", action: "opened", authorId: "1", pullRequestNumber: 7 },
  route: ({ repositoryId }) => "github.pull_request:" + repositoryId,
  // Both GitHub event families use the same saved repository list.
  webhook: { provider: "github", directory: "github.issue", resource: pullConfig.pick({ repositoryId: true }) },
});

const sentryConfig = z.strictObject({
  installationId: z.uuid().toLowerCase(),
  sentryProjectId: decimalId,
  action: sentryAction,
});
const sentry = source({
  type: "sentry.issue",
  rank: 2,
  title: "Sentry issue",
  icon: "sentry",
  delivery: "Signed Sentry internal integration webhook (issue resource).",
  subject: "Sentry issue ID",
  config: sentryConfig,
  data: sentryConfig,
  fields: {
    installationId: { label: "Installation UUID", hint: "Sentry internal integration installation UUID." },
    sentryProjectId: { label: "Sentry project ID", hint: "Numeric Sentry project ID." },
    action: { label: "Action", hint: "created or resolved." },
  },
  sample: { installationId: "00000000-0000-4000-8000-000000000001", sentryProjectId: "1", action: "created" },
  route: ({ installationId, sentryProjectId }) => "sentry.issue:" + installationId + ":" + sentryProjectId,
  webhook: {
    provider: "sentry",
    directory: "sentry.issue",
    resource: sentryConfig.pick({ installationId: true, sentryProjectId: true }),
  },
});

const scheduleConfig = z.strictObject({
  cron: z.string().trim().min(1).max(120),
  timeZone: z.string().trim().min(1).max(80),
});
const schedule = source({
  type: "cron.tick",
  rank: 4,
  title: "Schedule",
  icon: "clock",
  webhook: undefined,
  delivery: "Timer in the Foundry schedules service. Missed ticks never replay.",
  subject: "Trigger ID",
  config: scheduleConfig,
  data: scheduleConfig,
  fields: {
    cron: { label: "Cron expression", hint: "Five fields: minute hour day month weekday." },
    timeZone: { label: "Time zone", hint: "IANA time zone, such as UTC or America/New_York." },
  },
  sample: { cron: "0 9 * * 1", timeZone: "UTC" },
  // Every schedule owns its timer, so its ticks reach only that trigger.
  route: (_config, triggerId) => "cron.tick:" + triggerId,
});

export const taskChange = z.enum(["created", "status"]);
const task = source({
  type: "bb.task.changed",
  rank: 5,
  title: "Task changed",
  icon: "bb",
  webhook: undefined,
  delivery:
    "Trusted event from the BB Tasks plugin through foundry.taskChanged. Requires a Tasks build that publishes changes.",
  subject: "Task ID",
  config: z.strictObject({ change: taskChange.optional(), status: taskStatus.optional(), taskId: id.optional() }),
  data: z.strictObject({ change: taskChange, status: taskStatus, taskId: id, taskKey: id.describe("Task key") }),
  fields: {
    change: { label: "Change", hint: "created, or status when a task moves to another status. Omit to match both." },
    status: { label: "Status", hint: "The task's status after the change, such as in_review. Omit to match any." },
    taskId: { label: "Task ID", hint: "One task's ID. Omit to match every task in the project." },
  },
  sample: { change: "status", status: "in_review", taskId: "task_demo", taskKey: "TRG-1" },
  route: () => "bb.task.changed",
});

const threadFailed = source({
  type: "bb.thread.failed",
  rank: 7,
  title: "Thread failed",
  icon: "bb",
  webhook: undefined,
  delivery: "BB thread lifecycle callback when a thread in this project enters the error state.",
  subject: "Thread ID",
  config: threadConfig,
  data: threadData,
  fields: threadFields,
  sample: { scope: "root", providerId: "codex" },
  route: () => "bb.thread.failed",
});

/** Longest custom event name and mapped custom value. */
export const eventNameLimit = 96;
export const mappedLimit = 256;
const eventName = z
  .string()
  .max(eventNameLimit)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/);
const mapped = z.string().max(mappedLimit).regex(printable);
const customData = z.strictObject({ eventName, status: mapped, resource: mapped, value: mapped });
const customConfig = customData.partial({ status: true, resource: true, value: true });
const custom = source({
  type: "custom.webhook",
  rank: 3,
  title: "Custom webhook",
  icon: "webhook",
  delivery: "Authenticated JSON with an allowed event name and explicitly mapped fields.",
  subject: "Hashed delivery ID",
  config: customConfig,
  data: customData,
  fields: {
    eventName: { label: "Event name", hint: "Exact event name allowed by this webhook." },
    status: { label: "Status", hint: "Optional mapped status, for example failed." },
    resource: { label: "Resource", hint: "Optional mapped resource, for example production." },
    value: { label: "Value", hint: "Optional mapped scalar value, matched as text." },
  },
  sample: { eventName: "deployment.finished", status: "failed", resource: "production", value: "42" },
  route: ({ eventName }) => "custom.webhook:" + eventName,
  webhook: { provider: "custom", directory: "custom.webhook", resource: customConfig.pick({ eventName: true }) },
});

/**
 * Every source. Event, definition, trigger, output, resource and webhook schemas all derive from this
 * list. Append new sources: describe and the reader contract list sources in this order.
 */
export const sources = [thread, github, sentry, schedule, task, threadFailed, custom, pull] as const;
export type Source = (typeof sources)[number];
export type EventType = Source["type"];
export type SourceIcon = Source["icon"];
export const eventType = z.enum(sources.map(({ type }) => type));

/** Sources in picker and catalog order. */
export const rankedSources = [...sources].sort((a, b) => a.rank - b.rank);

export function sourceOf<T extends EventType>(type: T): Extract<Source, { type: T }> {
  const found = sources.find((candidate): candidate is Extract<Source, { type: T }> => candidate.type === type);
  if (!found) throw new Error("unsupported_event_type");
  return found;
}

type ExternalSource = Extract<Source, { webhook: WebhookSpec }>;
/** A source delivered by an authenticated webhook. */
export type ExternalType = ExternalSource["type"];
export const externalSources = sources.filter(
  (candidate): candidate is ExternalSource => candidate.webhook !== undefined,
);

export function external(type: string): type is ExternalType {
  return externalSources.some((candidate) => candidate.type === type);
}

export const externalType = z.enum(externalSources.map(({ type }) => type));
export const webhookProvider = z.enum([...new Set(externalSources.map(({ webhook }) => webhook.provider))]);
/** The webhook provider for each external source. */
export function providerFor(type: ExternalType) {
  return sourceOf(type).webhook.provider;
}

/** Config values, or event data, typed loosely for routing. */
export type ConfigValues = Record<string, string | number | undefined>;

export function route(type: EventType, values: ConfigValues, owner: string): string {
  return sourceOf(type).route(values, owner);
}

export const eventSchema = variants(sources.map((s) => s.eventSchema));
export type TriggerEvent = z.infer<typeof eventSchema>;
type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An observed occurrence before it is assigned to projects. The key identifies repeated deliveries. */
export type Occurrence = Without<TriggerEvent, "id" | "projectId" | "schemaVersion"> & { key: string };

/** A trigger's source and conditions. Each revision stores one. */
export const definition = variants(sources.map((s) => s.conditions));
export type Definition = z.infer<typeof definition>;

/** The fields a reader receives for one event type, for grant previews and docs. */
export function eventFields(type: EventType): string[] {
  return [
    ...Object.keys(envelope).concat("type"),
    ...Object.keys(sourceOf(type).data.shape).map((field) => "data." + field),
  ];
}
