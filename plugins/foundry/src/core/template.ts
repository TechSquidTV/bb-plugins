import { customTextFields, type Unmapped } from "./webhooks";
import { z } from "zod";
import { TriggerError } from "./errors";
import { resolveOutputs, type OutputValues } from "./outputs";
import { outputText, templateVariables, variableTokenPattern } from "./variables";
import type { EventType } from "./sources";
import { taskPlan, type TaskPlan } from "./tasks";

type TemplateText = Pick<TaskPlan, "title" | "instructions">;

export function invalidTemplateField(type: EventType, plan: TemplateText, unmapped?: Unmapped) {
  const allowed = new Set(templateVariables(type, unmapped).map(({ key }) => key));
  for (const field of ["title", "instructions"] as const) {
    const text = plan[field];
    if (
      /\{\{\{|\}\}\}/.test(text) ||
      (field === "title" && /[\r\n]/.test(text)) ||
      /\{\{|\}\}/.test(text.replace(variableTokenPattern, "")) ||
      Array.from(text.matchAll(variableTokenPattern)).some((match) => !allowed.has(match[1] ?? ""))
    ) {
      return field;
    }
  }
  return null;
}

export function validateTemplate(type: EventType, plan: TemplateText, unmapped?: Unmapped) {
  const field = invalidTemplateField(type, plan, unmapped);
  if (field) throw new TriggerError("invalid_template", { field });
}

export const generatedTask = z.strictObject({
  title: taskPlan.shape.title,
  description: z.string().max(6000),
});
export type GeneratedTask = z.infer<typeof generatedTask>;
function bounded(text: string, length: number) {
  if (text.length <= length) return text;
  return text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

/**
 * Mark text a webhook sender wrote, so it never reads as part of the operator's own title or
 * instructions. The JSON string keeps the value from closing the marker itself.
 */
function untrustedText(value: string) {
  return "[untrusted event data: " + JSON.stringify(value) + "]";
}

/** Single pass over operator-authored text. Event strings never become executable expressions or nested variables. */
export function renderTask(plan: TaskPlan, ...args: Parameters<typeof resolveOutputs>): GeneratedTask {
  const task = renderResolvedTask(plan, resolveOutputs(...args));
  if (!task) throw new TriggerError("invalid_template", { field: "title" });
  return task;
}

export function renderResolvedTask(plan: TaskPlan, outputs: OutputValues): GeneratedTask | null {
  validateTemplate(outputs.type, plan);
  const fields = outputText(outputs);
  function lookup(key: string) {
    const value = fields.get(key);
    if (value === undefined) throw new TriggerError("invalid_template");
    return value;
  }
  const senderText = new Set<string>(outputs.type === "custom.webhook" ? customTextFields : []);
  const fill = (value: string) =>
    value.replace(variableTokenPattern, (_, key: string) => {
      const text = lookup(key);
      return text && senderText.has(key) ? untrustedText(text) : text;
    });
  const title = bounded(fill(plan.title).trim(), 160);
  if (!title) return null;
  const instructions = bounded(fill(plan.instructions), 4000);
  const footer =
    plan.includeEventDetails &&
    templateVariables(outputs.type)
      .filter((v) => v.group === "outputs" && v.type !== "Object" && lookup(v.key) !== "")
      .map(({ key, label }) => label + " " + lookup(key))
      .join(" · ");
  const description = [
    instructions,
    plan.reference && "Reference task " + plan.reference.key,
    footer && "---",
    footer && "From " + lookup("trigger.name") + " · " + lookup("formatted.date") + " · " + lookup("formatted.time"),
    footer && "Event data (untrusted)  \n" + footer,
  ]
    .filter(Boolean)
    .join("\n\n");
  return generatedTask.parse({ title, description });
}
