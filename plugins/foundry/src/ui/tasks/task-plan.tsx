import { Disclosure } from "../shared/disclosure";
import type { Unmapped } from "../../core/webhooks";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { taskStatusLabel } from "../../core/catalog";
import type { OutputValues } from "../../core/outputs";
import type { EventType } from "../../core/sources";
import { PresetPicker, usePresets } from "./presets";
import { initialPlan } from "../triggers/suggestions";

import { unassigned, allowsAgent, taskPlan, type TaskPlan } from "../../core/tasks";
import { Button } from "bb-plugins-ui";
import { useTrackers } from "../data/queries";
import { QueryStatus } from "../shared/query-status";
import { fieldNames, titleLimit, type Field, type PlanErrors } from "./plan-errors";
import { TaskPicker } from "./task-picker";
import { TemplateInput, type TemplateInputHandle } from "./template/template-input";
import { TaskComposer } from "./template/task-composer";
import { TemplateText } from "./template/template-text";
import { VariableMenu } from "./template/variable-menu";
import { variableChoices } from "./template/variables";
import "./tasks.css";

const modeLabels: Record<TaskPlan["mode"], string> = {
  review: "After review",
  automatic: "Automatically on future matches",
};

type Kept = { projectId: string; type: EventType; plan: TaskPlan };

export function TaskPlanEditor({
  projectId,
  type,
  example,
  unavailable,
  value,
  onChange,

  disabled,
  errors = {},
  presetError,
  bearer = false,
  advanced,
  onDefaultTracker,
}: {
  errors?: PlanErrors;
  presetError?: string | undefined;
  bearer?: boolean;
  advanced?: React.ReactNode;
  onDefaultTracker?: (trackerId: string) => void;
  projectId: string;
  type: EventType;
  value: TaskPlan | null;
  onChange: (plan: TaskPlan | null) => void;
  unavailable?: Unmapped;
  example?: OutputValues | null;

  disabled: boolean;
}) {
  const id = useId();
  const variables = useMemo(() => variableChoices(type, example, unavailable), [type, example, unavailable]);
  const trackers = useTrackers(projectId, Boolean(value) && !disabled);
  const presets = usePresets(Boolean(value?.agent));

  const choices = trackers.data ?? [];
  const currentTracker = value?.trackerId ?? "";
  const missingTracker = Boolean(currentTracker) && !choices.some(({ id }) => id === currentTracker);
  const sole = trackers.isSuccess && choices.length === 1 ? choices[0] : undefined;
  const fields = { title: useRef<TemplateInputHandle>(null), instructions: useRef<TemplateInputHandle>(null) };
  const [target, setTarget] = useState<Field>("instructions");
  const [addingReference, setAddingReference] = useState(false);
  // The last plan typed in this editor, so switching to Record only and back keeps edits.
  const kept = useRef<Kept | null>(null);
  const shownProject = useRef(projectId);

  useEffect(() => {
    if (value) kept.current = { projectId, type, plan: value };
  }, [value, projectId, type]);
  useEffect(() => {
    if (shownProject.current === projectId) return;
    shownProject.current = projectId;
    setAddingReference(false);
    if (value && (value.trackerId || value.reference)) onChange({ ...value, trackerId: "", reference: null });
  }, [projectId, value, onChange]);
  // Select the only linked tracker for a blank plan. A saved tracker that is no longer linked stays visible.
  useEffect(() => {
    if (!value || disabled || value.trackerId || !sole) return;
    onDefaultTracker?.(sole.id);
    onChange({ ...value, trackerId: sole.id, reference: null });
  }, [value, disabled, sole, onChange, onDefaultTracker]);

  function choose(action: string) {
    if (action === "record") {
      setAddingReference(false);
      onChange(null);
      return;
    }
    if (action !== "review" && action !== "automatic") return;
    if (bearer && action === "automatic") return;
    const previous = kept.current;
    const plan =
      value ??
      (previous?.type === type
        ? {
            ...previous.plan,
            ...(previous.projectId !== projectId && { trackerId: "", reference: null }),
          }
        : initialPlan(type));
    onChange({ ...(action === "review" ? unassigned(plan) : plan), mode: action });
  }

  const showReference = value && (value.reference !== null || addingReference);
  return (
    <fieldset className="trg-stack trg-task-plan trg-clause" disabled={disabled}>
      <legend className="trg-sr">Then</legend>
      <div className="trg-clause-row">
        <span className="trg-clause-word" aria-hidden>
          Then
        </span>
        <label className="trg-clause-control">
          <span className="trg-sr">Action</span>
          <select value={value?.mode ?? "record"} onChange={(event) => choose(event.target.value)}>
            {!bearer && <option value="automatic">Create a task</option>}
            <option value="review">Propose a task for review</option>
            <option value="record">Record matches only</option>
          </select>
        </label>
      </div>
      {!value && <p className="trg-muted">Matches are recorded privately. No task is created.</p>}
      {value?.mode === "review" && (
        <p className="trg-muted">
          {bearer
            ? "Bearer webhooks require approval before creating each task."
            : "Review each match in Activity → Event history before creating a task. No agent starts."}
        </p>
      )}
      {value && (
        <section className="trg-task-template" aria-label="Task template">
          <strong>Task title</strong>
          <TemplateInput
            ref={fields.title}
            label="Task title"
            className="trg-task-title"
            value={value.title}
            invalid={Boolean(errors.title)}
            describedBy={errors.title ? id + "-title-error" : undefined}
            placeholder="Task title"
            variables={variables}
            maxLength={titleLimit}
            disabled={disabled}
            onFocus={() => setTarget("title")}
            onChange={(title) => onChange({ ...value, title })}
          />
          {errors.title && (
            <p role="alert" id={id + "-title-error"} className="trg-error">
              {errors.title}
            </p>
          )}
          <TaskComposer
            ref={fields.instructions}
            value={value.instructions}
            variables={variables}
            disabled={disabled}
            invalid={Boolean(errors.instructions)}
            describedBy={errors.instructions ? id + "-description-error" : id + "-markdown"}
            onFocus={() => setTarget("instructions")}
            onChange={(instructions) => onChange({ ...value, instructions })}
          />
          {errors.instructions && (
            <p role="alert" id={id + "-description-error"} className="trg-error">
              {errors.instructions}
            </p>
          )}
          <p id={`${id}-markdown`} className="trg-muted trg-task-note">
            Type <code>{"{{"}</code> for variables. Shift+Enter adds a line. Enter applies edits to this draft.
          </p>
          <div className="trg-actions trg-template-actions">
            <VariableMenu
              variables={variables}
              target={fieldNames[target]}
              disabled={disabled}
              onInsert={(key) => fields[target].current?.insert(key)}
            />
            {!showReference && (
              <Button
                className="trg-task-chip"
                disabled={disabled || !value.trackerId || missingTracker}
                onClick={() => setAddingReference(true)}
              >
                Add reference
              </Button>
            )}
          </div>
          <div className="trg-task-properties">
            <label className="trg-task-property">
              <span>Linked tracker</span>
              <select
                aria-invalid={Boolean(errors.trackerId)}
                aria-describedby={errors.trackerId ? id + "-tracker-error" : undefined}
                value={value.trackerId}
                disabled={!trackers.data || choices.length === 0}
                onChange={(event) => {
                  setAddingReference(false);
                  onChange({ ...value, trackerId: event.target.value, reference: null });
                }}
              >
                <option value="" disabled>
                  Choose tracker
                </option>
                {missingTracker && (
                  <option value={currentTracker} disabled>
                    {trackers.isSuccess ? "Tracker is no longer linked" : currentTracker}
                  </option>
                )}
                {choices.map(({ id, name, prefix }) => (
                  <option key={id} value={id}>
                    {name} ({prefix})
                  </option>
                ))}
              </select>
            </label>
            <label className="trg-task-property">
              <span>Initial task status</span>
              <select
                value={value.status}
                onChange={(event) => {
                  const result = taskPlan.shape.status.safeParse(event.target.value);
                  if (result.success) onChange({ ...value, status: result.data });
                }}
              >
                {taskPlan.shape.status.options.map((status) => (
                  <option key={status} value={status}>
                    {taskStatusLabel[status]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {errors.trackerId && (
            <p role="alert" data-field-error tabIndex={-1} id={id + "-tracker-error"} className="trg-error">
              {errors.trackerId}
            </p>
          )}
          {!projectId && <p className="trg-muted">Choose a BB project to see its linked trackers.</p>}
          {!disabled && (
            <QueryStatus
              query={trackers}
              loading="Loading linked trackers…"
              fallback="Could not load linked trackers."
            />
          )}
          {trackers.isSuccess && choices.length === 0 && (
            <p className="trg-muted" role="status">
              This project has no linked trackers.
            </p>
          )}
          {trackers.isSuccess && missingTracker && (
            <p className="trg-error" role="alert">
              The saved tracker is no longer linked to this project. Choose another tracker.
            </p>
          )}
          {value.mode === "automatic" &&
            (allowsAgent(type) ? (
              <>
                <label>
                  Assignment
                  <select
                    value={value.agent ? "agent" : "none"}
                    onChange={(e) =>
                      onChange(
                        e.target.value === "agent"
                          ? { ...value, agent: { id: "", fingerprint: "" } }
                          : unassigned(value),
                      )
                    }
                  >
                    <option value="none">Leave unassigned</option>
                    <option value="agent">Run with agent</option>
                  </select>
                </label>
                {value.agent && (
                  <PresetPicker
                    error={presetError}
                    label="Agent preset"
                    projectId={projectId}
                    presets={presets}
                    agent={value.agent}
                    onSelect={({ id, fingerprint }) => onChange({ ...value, agent: { id, fingerprint } })}
                  />
                )}
                <p className="trg-muted">
                  {value.agent
                    ? "Each match creates a task and starts an agent with this preset."
                    : "Each match creates a task. No agent starts."}
                </p>
              </>
            ) : (
              <p className="trg-muted">Thread events create unassigned tasks to prevent agent loops.</p>
            ))}
          <label className="trg-event-details">
            <input
              type="checkbox"
              checked={value.includeEventDetails ?? false}
              onChange={(event) => onChange({ ...value, includeEventDetails: event.target.checked })}
            />
            Include event details in task description
          </label>
          {showReference && (
            <TaskPicker
              projectId={projectId}
              trackerId={value.trackerId}
              value={value.reference}
              startOpen={addingReference && value.reference === null}
              onChange={(reference) => onChange({ ...value, reference })}
              disabled={disabled || missingTracker}
            />
          )}
        </section>
      )}
      <Disclosure className="trg-wide trg-technical" label="Advanced">
        {advanced}
      </Disclosure>
    </fieldset>
  );
}

export function TaskPlanSummary({ plan, projectId, type }: { plan: TaskPlan; projectId: string; type?: EventType }) {
  const trackers = useTrackers(projectId);
  const tracker = trackers.data?.find((item) => item.id === plan.trackerId);
  return (
    <p className="trg-task-summary">
      Create task <strong>{type ? <TemplateText type={type} value={plan.title} /> : plan.title}</strong> in{" "}
      {tracker ? tracker.name + " (" + tracker.prefix + ")" : plan.trackerId}
      <span className="trg-meta">
        <span>Initial status {taskStatusLabel[plan.status]}</span>
        <span>{modeLabels[plan.mode]}</span>
        {plan.agent && <span>Run with preset {plan.agent.id}</span>}
        {plan.includeEventDetails && <span>Includes event details</span>}
        {plan.reference && <span>References {plan.reference.key}</span>}
      </span>
    </p>
  );
}
