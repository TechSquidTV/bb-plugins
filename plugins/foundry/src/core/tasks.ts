import type { EventType } from "./sources";
import { presetSchema } from "./preset";
import { z } from "zod";
import { id as identifier } from "./schema";
export const taskStatus = z.enum(["backlog", "todo", "in_progress", "in_review", "done", "canceled"]);
export const tracker = z.strictObject({ id: identifier, prefix: identifier, name: z.string() });
export const taskRef = z.strictObject({ id: identifier, key: identifier });
export const taskChoice = taskRef.extend({ title: z.string(), status: taskStatus });
const presetPin = presetSchema.pick({ id: true, fingerprint: true });
export function allowsAgent(type: EventType) {
  return !type.startsWith("bb.thread.");
}
export const taskPlan = z
  .strictObject({
    trackerId: identifier,
    reference: taskRef.nullable(),
    title: z.string().trim().min(1).max(160),
    includeEventDetails: z.boolean().optional(),
    instructions: z.string().trim().max(2000),
    status: z.enum(["backlog", "todo"]),
    mode: z.enum(["review", "automatic"]),
    agent: presetPin.optional(),
  })
  .refine((plan) => !plan.agent || plan.mode === "automatic", "Agents require automatic task creation");
const planKeys = [...Object.keys(taskPlan.shape), ...Object.keys(taskRef.shape), ...Object.keys(presetPin.shape)];
/** Plans are equal when every field matches, regardless of key order. */
export function samePlan(a: TaskPlan | null, b: TaskPlan | null): boolean {
  return JSON.stringify(a, planKeys) === JSON.stringify(b, planKeys);
}
export const taskReceipt = z.strictObject({
  limit: z.enum(["trigger", "installation"]).optional(),
  state: z.enum(["pending", "uncertain", "blocked", "created", "dismissed"]),
  task: taskRef.nullable(),
  dispatch: z.enum(["pending", "uncertain", "started"]).nullable(),
  threadId: identifier.nullable(),
});
export function unassigned(plan: TaskPlan): TaskPlan {
  const copy = { ...plan };
  delete copy.agent;
  return copy;
}
export type TaskPlan = z.infer<typeof taskPlan>;
/** A reserved action that has not finished. */
export const pendingReceipt: TaskReceipt = { state: "pending", task: null, dispatch: null, threadId: null };
export type TaskRef = z.infer<typeof taskRef>;
export type TaskChoice = z.infer<typeof taskChoice>;
export type TaskReceipt = z.infer<typeof taskReceipt>;
