import { useState } from "react";
import { type CatalogEntry } from "../../../core/catalog";
import { external, type EventType } from "../../../core/sources";
import type { TaskPlan } from "../../../core/tasks";
import type { Result } from "../../data/queries";
import { localZone } from "../../schedule/zones";
import { draftHandoff } from "../../shared/settings-handoff";
import { kinds } from "../../webhooks/kinds";
import type { FormValues } from "../source";
import { copyName, initialPlan } from "../suggestions";
import { useProjectChoice, type ProjectChoice } from "./project-choice";

type Detail = NonNullable<Result<"manage.detail">>;

// Kept across a settings visit, keyed by destination and project.
type DraftValues = {
  selectedHook: string;
  watchTracker: string;
  projectId: string;
  type: EventType | "";
  name: string;
  named: boolean;
  values: FormValues;
  plan: TaskPlan | null;
};
// `base` is the revision the draft was written against, so a save after the visit still conflicts
// with a revision saved elsewhere in the meantime.
type Snapshot = DraftValues & { baseline: DraftValues; base: Detail | undefined };

const handoff = draftHandoff<Snapshot>();

export type DraftSource = Omit<ProjectChoice, "onCancel"> & {
  detail?: Detail | undefined;
  duplicate?: Detail | undefined;
  insertedPlan?: TaskPlan | undefined;
  template?: CatalogEntry | undefined;
};

/** Choices that belong to one BB project: a watched task and saved webhook resources. */
export function withoutProjectChoices(type: EventType | "", values: FormValues): FormValues {
  const scoped = new Set(["taskId", "authorId", ...(external(type) ? kinds[type].ids.map(({ name }) => name) : [])]);
  return Object.fromEntries(Object.entries(values).filter(([key]) => !scoped.has(key)));
}

const stringValues = (config: Record<string, unknown>): FormValues =>
  Object.fromEntries(Object.entries(config).map(([key, value]) => [key, String(value)]));

function initialConditions(template?: CatalogEntry): FormValues {
  return template?.type === "cron.tick" && template.taskTitle
    ? { ...template.defaults, timeZone: localZone() }
    : (template?.defaults ?? {});
}

/**
 * The editable state of a trigger draft and the baseline it is compared with. It starts from a
 * kept draft, the trigger being edited, a copy, a template or nothing. A copy is an unlocked new
 * draft: it keeps conditions and the task plan, never a template pin or activation.
 */
export function useTriggerDraft({
  projects,
  initialProject,
  detail,
  duplicate,
  insertedPlan,
  template: requested,
}: DraftSource) {
  const copy = detail ? undefined : duplicate?.trigger;
  // A copy never carries a template pin.
  const template = copy ? undefined : requested;
  const key = [
    initialProject,
    template?.id,
    template?.version,
    detail?.trigger.id,
    copy && "copy",
    copy?.id,
    copy?.revision,
  ];
  const draft = handoff.useKeptDraft(key);
  const { projectId, project, choose } = useProjectChoice(
    projects,
    draft?.projectId ?? copy?.projectId ?? initialProject,
  );
  const [plan, setPlan] = useState<TaskPlan | null>(() =>
    draft
      ? draft.plan
      : detail
        ? (insertedPlan ?? detail.plan ?? null)
        : duplicate && copy
          ? (duplicate.plan ?? null)
          : template?.taskTitle
            ? initialPlan(template.type, template)
            : null,
  );
  const [base, setBase] = useState(draft ? draft.base : detail);
  const trigger = base?.trigger;
  const [type, setType] = useState<EventType | "">(draft?.type ?? trigger?.type ?? copy?.type ?? template?.type ?? "");
  // An entered, copied, saved or template name is kept; otherwise the name follows the conditions.
  const [named, setNamed] = useState(draft?.named ?? Boolean(trigger || copy || template));
  const [name, setName] = useState(
    () => draft?.name ?? (copy ? copyName(copy) : (trigger?.displayName ?? trigger?.name ?? template?.title ?? "")),
  );
  const [values, setValues] = useState<FormValues>(
    () => draft?.values ?? stringValues(trigger?.config ?? copy?.config ?? initialConditions(template)),
  );
  const [watchTracker, setWatchTracker] = useState(draft?.watchTracker ?? "");
  const [selectedHook, selectHook] = useState(draft?.selectedHook ?? trigger?.webhookId ?? copy?.webhookId ?? "");
  const snapshot: DraftValues = { selectedHook, watchTracker, projectId, type, name, named, values, plan };
  const [baseline, setBaseline] = useState(
    () => draft?.baseline ?? (insertedPlan ? { ...snapshot, plan: detail?.plan ?? null } : snapshot),
  );
  return {
    copy,
    template,
    project,
    projectId,
    chooseProject: choose,
    /** The trigger being edited, at the revision last loaded. */
    base,
    setBase,
    trigger,
    type,
    setType,
    named,
    setNamed,
    name,
    setName,
    values,
    setValues,
    plan,
    setPlan,
    watchTracker,
    setWatchTracker,
    selectedHook,
    selectHook,
    snapshot,
    setBaseline,
    modified: JSON.stringify(snapshot) !== JSON.stringify(baseline),
    /** Registers the draft to keep across a settings visit. Pass false while it must not be kept, such as during a save. */
    useHandoff: (keepable: boolean) =>
      handoff.useDraftHandoff(key, () => (keepable ? { ...snapshot, baseline, base } : undefined)),
  };
}
