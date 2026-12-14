import type { Unmapped } from "../../core/webhooks";
import { invalidTemplateField } from "../../core/template";
import type { EventType } from "../../core/sources";
import { taskPlan, type TaskPlan } from "../../core/tasks";

export const titleLimit = taskPlan.shape.title.maxLength ?? undefined;
const instructionsLimit = taskPlan.shape.instructions.maxLength ?? undefined;

/** A task template field that takes variables. */
export type Field = "title" | "instructions";
export const fieldNames: Record<Field, string> = { title: "task title", instructions: "task description" };

export type PlanErrors = Partial<Record<Field | "trackerId", string>>;

export function planErrors(type: EventType, plan: TaskPlan, unavailable?: Unmapped) {
  const errors: PlanErrors = {};
  const invalid = invalidTemplateField(type, plan, unavailable);
  if (!taskPlan.shape.title.safeParse(plan.title).success)
    errors.title = plan.title.trim() ? `Shorten the task title to ${titleLimit} characters.` : "Enter a task title.";
  if (!taskPlan.shape.instructions.safeParse(plan.instructions).success)
    errors.instructions = `Shorten the task description to ${instructionsLimit} characters.`;
  if (!taskPlan.shape.trackerId.safeParse(plan.trackerId).success)
    errors.trackerId = "Choose a linked tracker for this task.";
  if (invalid)
    errors[invalid] =
      invalid === "title" && /[\r\n]/.test(plan.title)
        ? "Keep the task title on one line."
        : `Replace the unsupported variable in the ${fieldNames[invalid]} using Insert variable.`;
  return errors;
}
