import { z } from "zod";
import { comparison, matchReason } from "./match";
import { revision, triggerSchema } from "./model";
import { id, timestamp as date } from "./schema";
import { taskPlan, taskReceipt } from "./tasks";
import { eventSchema, eventType } from "./sources";

export const maxPageItems = 100;
const eventData = z.union(eventSchema.options.map((option) => option.shape.data));

export function page<T extends z.ZodType>(item: T) {
  return z.strictObject({ items: z.array(item).max(maxPageItems), nextCursor: z.string().nullable() });
}
export type Page<T> = { items: T[]; nextCursor: string | null };

export const triggerStatus = z.enum(["all", "enabled", "disabled", "archived"]);
export const activityView = z.enum(["decisions", "firings"]);

const taskSummary = z.object({ taskMode: taskPlan.shape.mode.optional(), runsAgent: z.literal(true).optional() });
export type TaskSummary = z.infer<typeof taskSummary>;
export const summary = z.intersection(
  triggerSchema,
  taskSummary.extend({
    lastFiredAt: date.nullable(),
    activeSubscriptions: z.int().nonnegative(),
  }),
);

/** One recorded decision. Data is null once the event payload expires. */
export const activityItem = z.strictObject({
  eventId: id,
  revision,
  reason: matchReason,
  subject: id,
  receipt: taskReceipt.optional(),
  ...taskSummary.shape,
  occurredAt: date.nullable(),
  firingId: id.nullable(),
  data: eventData.nullable(),
});
export type ActivityItem = z.infer<typeof activityItem>;

export const evidence = activityItem.pick({ eventId: true, revision: true, reason: true, firingId: true }).extend({
  event: eventSchema.nullable(),
  compared: z.array(comparison).nullable(),
  duplicateCount: z.int().nonnegative(),
});
export type Evidence = z.infer<typeof evidence>;

export const retainedEvent = z.strictObject({ id, subject: id, occurredAt: date, data: eventData });

export const subscriptionState = z.enum(["active", "suspended"]);

/** One plugin's read access to one trigger revision, as owners see it. */
export const subscription = z.strictObject({
  subscriptionId: id,
  triggerId: id,
  revision,
  projectId: id,
  pluginId: id,
  state: subscriptionState,
  lastReadAt: date.nullable(),
});
export type Subscription = z.infer<typeof subscription>;

export const grantPreview = z.strictObject({
  projectId: id,
  triggerId: id,
  revision,
  pluginId: id,
  fields: z.array(z.string()),
  startingPosition: z.enum(["existing", "tail"]),
});
export type GrantPreview = z.infer<typeof grantPreview>;

/** Which recorded decisions the activity feed shows. Null project means every project. */
export const feedFilter = z.strictObject({
  projectId: id.nullable(),
  type: eventType.optional(),
  outcome: z.enum([
    "all",
    "blocked",
    "review",
    "pending",
    "uncertain",
    "created",
    "started",
    "dismissed",
    "recorded",
    "fired",
    "skipped",
  ]),
});
const count = z.int().nonnegative();
export const feedCounts = z.strictObject({ pending: count, projectPending: count, attention: count });
export type FeedCounts = z.infer<typeof feedCounts>;
export type FeedFilter = z.infer<typeof feedFilter>;

/** One decision in the activity feed, with its trigger as it is now. */
export const feedItem = z.strictObject({
  trigger: triggerSchema,
  item: activityItem,
  plan: taskPlan.nullable(),
  recordedAt: date,
});
export type FeedItem = z.infer<typeof feedItem>;

/** Projects in a stable order: by name, then ID. Paging relies on it. */
export function orderedProjects<T extends { id: string; name: string }>(projects: readonly T[]) {
  return [...projects].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
