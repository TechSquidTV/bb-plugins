import { displayName } from "../../../core/model";
import { definition, external, type EventType } from "../../../core/sources";
import { taskPlan, type TaskPlan } from "../../../core/tasks";
import { permits, unmappedFields, unmappedFilters, type Hook } from "../../../core/webhooks";
import { planErrors } from "../../tasks/plan-errors";
import { originNoun } from "../../webhooks/kinds";
import type { FormValues } from "../source";

export type DraftInput = {
  projectId: string;
  type: EventType | "";
  values: FormValues;
  /** The name as shown, typed or suggested. */
  name: string;
  plan: TaskPlan | null;
  /** The webhook the draft is bound to, when it is one the project can use. */
  hook: Hook | undefined;
  watchTracker: string;
};

/** Condition values without surrounding whitespace. An empty value clears a condition. */
export function trimValues(values: FormValues): FormValues {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]));
}

/**
 * Checks a trigger draft without side effects: invalid fields, task plan errors and every other
 * problem that stops a save, in form order.
 */
export function validateDraft({ projectId, type, values, name, plan, hook, watchTracker }: DraftInput) {
  const trimmed = trimValues(values);
  const config = Object.fromEntries(Object.entries(trimmed).filter(([, value]) => value !== ""));
  const parsed = definition.safeParse({ type, config });
  const mapping = hook?.settings.custom;
  const unavailable = unmappedFields(mapping);
  const unmapped = unmappedFilters(mapping, config);
  const needsReview = mapping?.auth === "bearer" && plan?.mode === "automatic";
  const outsideScope = Boolean(
    hook && type && parsed.success && !hook.settings.scopes.some((s) => permits(s, projectId, type, config)),
  );
  const unwatched = type === "bb.task.changed" && Boolean(watchTracker) && !values["taskId"];
  const errors = type && plan ? planErrors(type, plan, unavailable) : {};
  const fields = new Set(parsed.error?.issues.map(({ path }) => String(path[1] ?? path[0])) ?? []);
  if (!displayName.safeParse(name).success) fields.add("name");
  // Shown after the first attempt, never as a silently disabled button.
  const issues = {
    project: !projectId ? "Choose a BB project." : undefined,
    source: !type ? "Choose an event under When." : undefined,
    origin:
      external(type) && !hook ? `Choose a connected ${originNoun(type).one} under When, or connect one.` : undefined,
    mapping: unmapped.length ? "Clear the filters this webhook does not map, or choose another webhook." : undefined,
    scope: outsideScope
      ? "The chosen resource is no longer allowed by its webhook. Choose a connected one."
      : undefined,
    watch: unwatched ? "Choose a task to watch, or watch any task in this project." : undefined,
    preset: plan?.agent && !plan.agent.id ? "Choose an agent preset or leave the task unassigned." : undefined,
    review: needsReview
      ? "Bearer webhooks need manual review. Use a signed webhook for automatic creation."
      : undefined,
  };
  const blockers = Object.values(issues).filter((message) => message !== undefined);
  const blocked =
    blockers.length > 0 ||
    fields.size > 0 ||
    Object.keys(errors).length > 0 ||
    (plan !== null && !taskPlan.safeParse(plan).success);
  return { trimmed, config, parsed, unavailable, unmapped, unwatched, errors, fields, issues, blockers, blocked };
}
