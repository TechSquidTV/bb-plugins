import type { Unmapped } from "./webhooks";
import { z } from "zod";
import { sample } from "./match";
import { revision, type Trigger } from "./model";
import { id, timestamp, variants } from "./schema";
import { eventSubject, sourceOf, type Definition, type EventType, type TriggerEvent } from "./sources";

/** Only fields named here may leave the event as variables. Each leaf reuses its source validator. */
const subjectOrigin = Symbol("subject");
const origins = new WeakMap<z.ZodType, string | typeof subjectOrigin>();
type Scalar = string | number | boolean;
export type OutputValue = Scalar | readonly Scalar[] | { [key: string]: OutputValue };
function describeField<T extends z.ZodType>(schema: T, label: string): T {
  return schema.describe(label);
}

function fieldsFor<S extends Record<string, z.ZodType>>({
  data: { shape },
  subject,
}: {
  data: { shape: S };
  subject: string;
}) {
  function field<K extends keyof S & string>(key: K, label: string): S[K] {
    const source = shape[key];
    if (!source) throw new Error("missing_event_field");
    const schema = describeField(source, label);
    origins.set(schema, key);
    return schema;
  }
  const subjectId = eventSubject.describe(subject);
  origins.set(subjectId, subjectOrigin);
  return { field, id: subjectId };
}

export const references = new WeakMap<z.ZodType, { semantic: string; display: string; prefix: string }>();
function reference<const S extends z.ZodRawShape>(
  semantic: string,
  label: string,
  shape: S,
  display: keyof S & string,
  prefix = "",
) {
  const schema = z.strictObject(shape).describe(label);
  references.set(schema, { semantic, display, prefix });
  return schema;
}

const context = {
  event: z.strictObject({ id: id.describe("Event ID"), occurredAt: timestamp.describe("Event instant") }),
  trigger: z.strictObject({
    id: id.describe("Trigger ID"),
    name: z.string().describe("Trigger name"),
    revision: revision.describe("Revision"),
  }),
  formatted: z.strictObject({ date: z.string().describe("Event date"), time: z.string().describe("Event time") }),
};

function githubReferences(repositoryId: z.ZodString, authorId: z.ZodString, label: string) {
  return {
    repository: reference("github.repository", "Repository", { id: repositoryId }, "id", "Repository "),
    author: reference("github.user", label, { id: authorId }, "id", "User "),
  };
}

const custom = fieldsFor(sourceOf("custom.webhook"));
const pull = fieldsFor(sourceOf("github.pull_request"));
const github = fieldsFor(sourceOf("github.issue"));
const sentry = fieldsFor(sourceOf("sentry.issue"));
const task = fieldsFor(sourceOf("bb.task.changed"));
const schedule = fieldsFor(sourceOf("cron.tick"));
const thread = fieldsFor(sourceOf("bb.thread.created"));
const threadShape = {
  thread: reference(
    "bb.thread",
    "Thread",
    {
      id: thread.id,
      providerId: thread.field("providerId", "Provider ID"),
      scope: thread.field("scope", "Thread scope"),
    },
    "id",
    "Thread ",
  ),
};

/** The outputs of every source. Each source must have an entry. */
function outputsOf<T extends EventType, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.strictObject({ type: z.literal(type), ...context, ...shape });
}
export const outputValues = variants([
  outputsOf("bb.thread.created", threadShape),
  outputsOf("bb.thread.failed", threadShape),
  outputsOf("custom.webhook", {
    eventName: custom.field("eventName", "Event name"),
    status: custom.field("status", "Status"),
    resource: custom.field("resource", "Resource"),
    value: custom.field("value", "Value"),
  }),
  outputsOf("github.pull_request", {
    pullRequest: reference(
      "github.pull_request",
      "GitHub pull request",
      {
        id: pull.id,
        number: pull.field("pullRequestNumber", "Pull request number"),
        ...githubReferences(
          pull.field("repositoryId", "Repository ID"),
          pull.field("authorId", "Pull request author ID"),
          "Pull request author",
        ),
      },
      "number",
      "GitHub pull request #",
    ),
    action: pull.field("action", "Action"),
  }),
  outputsOf("github.issue", {
    issue: reference(
      "github.issue",
      "GitHub issue",
      {
        id: github.id,
        number: github.field("issueNumber", "Issue number"),
        ...githubReferences(
          github.field("repositoryId", "Repository ID"),
          github.field("authorId", "Issue author ID"),
          "Issue author",
        ),
      },
      "number",
      "GitHub issue #",
    ),
    action: github.field("action", "Action"),
  }),
  outputsOf("sentry.issue", {
    issue: reference(
      "sentry.issue",
      "Sentry issue",
      {
        id: sentry.id,
        project: reference(
          "sentry.project",
          "Sentry project",
          { id: sentry.field("sentryProjectId", "Sentry project ID") },
          "id",
          "Project ",
        ),
      },
      "id",
      "Sentry issue ",
    ),
    action: sentry.field("action", "Action"),
  }),
  outputsOf("bb.task.changed", {
    task: reference(
      "bb.task",
      "Task",
      {
        id: task.id,
        key: task.field("taskKey", "Task key"),
        status: task.field("status", "Status"),
      },
      "key",
    ),
    change: task.field("change", "Change"),
  }),
  outputsOf("cron.tick", {
    schedule: reference(
      "cron.schedule",
      "Schedule",
      { id: schedule.id, timeZone: schedule.field("timeZone", "Time zone") },
      "id",
      "Schedule ",
    ),
  }),
]);
export type OutputValues = z.infer<typeof outputValues>;

export function sourceShape(type: OutputValues["type"]) {
  const schema = outputValues.options.find((option) => option.shape.type.value === type);
  if (!schema) throw new Error("unsupported_event_type");
  const { type: _type, event, trigger, formatted, ...outputs } = schema.shape;
  return { outputs, event: event.shape, trigger: trigger.shape, formatted: formatted.shape };
}

type Input = Pick<TriggerEvent, "type" | "id" | "subject" | "occurredAt" | "data">;
type Owner = Pick<Trigger, "id" | "name" | "displayName" | "revision">;

export function exampleEvent(definition: Definition, instant: string, triggerId: string, unmapped?: Unmapped): Input {
  const data = sample(definition, unmapped);
  const subject = "taskId" in data ? data.taskId : definition.type === "cron.tick" ? triggerId : "sample";
  return { type: definition.type, id: "evt_sample", subject, occurredAt: instant, data };
}

function formatInstant(event: Input) {
  const timeZone = "timeZone" in event.data ? event.data.timeZone : "UTC";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(event.occurredAt));
  const part = (name: string) => parts.find((p) => p.type === name)?.value ?? "";
  const date = part("month") + " " + part("day") + ", " + part("year");
  const time = part("hour") + ":" + part("minute") + " " + timeZone;
  return { date, time };
}

export function resolveOutputs(owner: Owner, event: Input): OutputValues {
  const data: Record<string, OutputValue> = sourceOf(event.type).data.parse(event.data);
  function project(shape: z.ZodRawShape): Record<string, OutputValue> {
    const result: Record<string, OutputValue> = {};
    for (const [name, schema] of Object.entries(shape)) {
      if (schema instanceof z.ZodObject) {
        result[name] = project(schema.shape);
        continue;
      }
      if (!(schema instanceof z.ZodType)) throw new Error("invalid_output");
      const key = origins.get(schema);
      const value = key === subjectOrigin ? event.subject : key && data[key];
      if (value === undefined) throw new Error("missing_output_origin");
      result[name] = value;
    }
    return result;
  }
  return outputValues.parse({
    type: event.type,
    ...project(sourceShape(event.type).outputs),
    event: { id: event.id, occurredAt: event.occurredAt },
    trigger: { id: owner.id, name: owner.displayName ?? owner.name, revision: owner.revision },
    formatted: formatInstant(event),
  });
}
