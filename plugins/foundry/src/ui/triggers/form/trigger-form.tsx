import { useRpc } from "@get-bb/plugin-sdk/app";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useId, useRef, useState, type FormEvent } from "react";
import { unassigned } from "../../../core/tasks";
import { internalName, type Trigger } from "../../../core/model";
import { eventFields, external, type EventType } from "../../../core/sources";
import { permits } from "../../../core/webhooks";
import type { managementContract, ManagementInput } from "../../../management-contract";
import { detailKey, queries, refreshProject } from "../../data/queries";
import { localZone } from "../../schedule/zones";
import { useSchedulePreview } from "../../schedule/use-schedule-preview";
import { Button } from "bb-plugins-ui";
import { Failure, isConflict } from "../../shared/failure";

import { ProjectSelect } from "../../shared/project-select";
import { TaskPlanEditor } from "../../tasks/task-plan";
import { useAccess } from "../../integrations/access";
import { kinds, sameResource, type Resource } from "../../webhooks/kinds";
import { ConnectDialog, originsOf, type Origin } from "../../webhooks/origin";
import { resourceKey } from "../../webhooks/resources";
import { useDraftChanges } from "../draft-navigation";
import { SourceIcon, type FormValues } from "../source";
import { nameLimit, suggestedName, initialPlan } from "../suggestions";
import type { ProjectChoice } from "./project-choice";
import { RevisionPreview } from "./revision-preview";
import { TaskExample, taskExample } from "./task-example";
import { useTriggerDraft, withoutProjectChoices, type DraftSource } from "./use-trigger-draft";
import { trimValues, validateDraft } from "./validate";
import { WhenClause } from "./when-clause";

/** The label of a saved resource these conditions use. Reads what the webhook fields loaded; never fetches. */
function useResourceLabel(projectId: string, type: EventType | "", values: FormValues) {
  const cached = useQuery<{ items: Resource[] }>(
    {
      queryKey: resourceKey(projectId, external(type) ? type : ""),
      enabled: false,
    },
    queries,
  );
  if (!external(type)) return undefined;
  return cached.data?.items.find((item) => sameResource(item, kinds[type], values))?.label;
}

/**
 * Create a trigger from scratch, a template or a copy of another trigger, or
 * edit a trigger's conditions as a new revision. A copy is an unlocked new
 * draft: it keeps conditions and the task plan, never grants, history, a
 * template pin or the original ID, and requires separate activation.
 */
export function TriggerForm({
  onSave,
  onCancel,
  ...source
}: ProjectChoice & DraftSource & { onSave: (trigger: Trigger) => void }) {
  const { projects } = source;
  const rpc = useRpc<typeof managementContract>();
  const id = useId();
  const draft = useTriggerDraft(source);
  const {
    copy,
    template,
    project,
    projectId,
    base,
    trigger,
    type,
    named,
    name,
    values,
    plan: storedPlan,
    selectedHook,
  } = draft;
  const { setValues, selectHook, setBaseline } = draft;
  const [connecting, setConnecting] = useState(false);
  const locked = Boolean(trigger || template);
  const access = useAccess(projectId, { webhooks: !locked || external(type), tasks: !locked });
  const hooks = access.health;
  const [attempt, setAttempt] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (!attempt) return;
    const field = formRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]:not(:disabled), [data-field-error]',
    );
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }, [attempt]);
  const [missing, setMissing] = useState(false);
  const affected = base?.subscriptions.filter(({ revision }) => revision === trigger?.revision) ?? [];
  const origins = external(type) ? originsOf(hooks.data, projectId, type) : [];
  const choices = [...new Set(origins.map(({ hook }) => hook))];
  const webhookId = selectedHook || undefined;
  const selected = choices.find((h) => h.id === webhookId);
  const bearer = selected?.settings.custom?.auth === "bearer";
  const plan = bearer && storedPlan ? { ...unassigned(storedPlan), mode: "review" as const } : storedPlan;
  const resourceIds = external(type) ? kinds[type].ids.map(({ name }) => name) : [];
  const unbound = !selectedHook && resourceIds.every((name) => !values[name]);
  function bind(hookId: string, scope: FormValues) {
    selectHook(hookId);
    setValues({ ...values, ...scope });
  }
  // A fresh draft takes the project's only connected resource. An existing binding is never replaced.
  const sole = !trigger && !copy && unbound && origins.length === 1 ? origins[0] : undefined;
  const soleKey = sole && JSON.stringify([sole.hook.id, sole.config]);
  useEffect(() => {
    if (!sole) return;
    // Apply the same fill to the baseline as a delta so an automatic choice never counts as an edit,
    // even when another automatic fill, such as the sole tracker, lands in the same commit.
    setBaseline((original) =>
      original.projectId === projectId && !original.selectedHook
        ? { ...original, selectedHook: sole.hook.id, values: { ...original.values, ...sole.config } }
        : original,
    );
    selectHook(sole.hook.id);
    setValues({ ...values, ...sole.config });
    // Runs once for each newly available sole choice, not on every edit.
  }, [soleKey]);
  const schedule = useSchedulePreview(values, type === "cron.tick");
  const [sampleTime] = useState(() => new Date().toISOString());
  // A schedule waits for its own preview, which reports progress and errors beside the fields.
  const previewing = type === "cron.tick" && !schedule.data;

  const place = useResourceLabel(projectId, type, trimValues(values));
  const shownName = named ? name : suggestedName(type, trimValues(values), place);
  const label = shownName.trim();
  const slug = internalName(label);
  const check = validateDraft({
    projectId,
    type,
    values,
    name: shownName,
    plan,
    hook: selected,
    watchTracker: draft.watchTracker,
  });
  const { trimmed, config, parsed, unavailable, errors } = check;
  const issues = attempt ? check.issues : undefined;
  const invalid = attempt ? check.fields : new Set<string>();
  // A source supplies the suggested name. Ask for it before flagging an untouched name.
  const nameError = invalid.has("name") && (named || Boolean(type));
  const overlapping =
    plan?.mode === "automatic" &&
    type !== "" &&
    choices.some((h) => h !== selected && h.settings.scopes.some((s) => permits(s, projectId, type, config)));
  const example = taskExample({
    plan,
    draft: parsed.success && !previewing && !check.unwatched ? parsed.data : undefined,
    name: label,
    trigger,
    at: schedule.data?.[0] ?? sampleTime,
    unavailable,
    errors,
  });

  const save = useMutation(
    {
      mutationFn: (input: ManagementInput<"manage.create" | "manage.edit">) =>
        "triggerId" in input ? rpc.call("manage.edit", input) : rpc.call("manage.create", input),
      onSuccess: (saved) => refreshProject(saved.projectId),
    },
    queries,
  );

  draft.useHandoff(!save.isPending);
  useDraftChanges(!save.isPending && !save.isSuccess && draft.modified);

  const reload = useMutation(
    {
      mutationFn: async (triggerId: string) => {
        const current = await rpc.call("manage.detail", { projectId, triggerId });
        queries.setQueryData(detailKey(projectId, triggerId), current);
        return current;
      },
      onSuccess: (current) => {
        if (!current) {
          setMissing(true);
          return;
        }
        draft.setBase(current);
        // Local input wins: take the saved webhook only when this draft never chose another.
        if (selectedHook === (trigger?.webhookId ?? "")) selectHook(current.trigger.webhookId ?? "");
        save.reset();
      },
    },
    queries,
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (previewing || save.isPending) return;
    if (check.blocked) {
      setAttempt((count) => count + 1);
      return;
    }
    if (!type) return;
    const common = { projectId, ...(webhookId && { webhookId }) };
    save.mutate(
      trigger
        ? {
            ...common,
            triggerId: trigger.id,
            revision: trigger.revision,
            config: trimmed,
            plan,
            seenGrants: affected.map(({ subscriptionId }) => subscriptionId),
          }
        : {
            ...common,
            name: slug,
            ...(label !== slug && { displayName: label }),
            type,
            // As in an edit, an empty value clears a template default and the service drops it.
            config: trimmed,
            ...(plan && { plan }),
            ...(template && { template: { id: template.id, version: template.version } }),
          },
      { onSuccess: onSave },
    );
  }

  return (
    <div className="trg-template-form">
      <form ref={formRef} className="trg-form trg-editor" onSubmit={submit} noValidate>
        <h2 className="trg-source-title">
          {type && <SourceIcon type={type} />}
          {trigger ? "Edit trigger" : copy ? "Duplicate trigger" : "New trigger"}
        </h2>
        {copy && (
          <p className="trg-muted">
            A new disabled draft. Grants, history and any template pin stay with the original.
          </p>
        )}
        {/* Webhook setup is handled in When; other template prerequisites are stated here. */}
        {template?.requires && !external(template.type) && <p className="trg-muted">{template.requires}.</p>}
        <div className="trg-basics">
          {trigger ? (
            <p className="trg-meta">
              Project <strong>{project?.name}</strong>
            </p>
          ) : (
            <div className="trg-project-field">
              <label>
                Project
                <ProjectSelect
                  projects={projects}
                  invalid={!!issues?.project}
                  describedBy={issues?.project ? id + "-project-error" : undefined}
                  value={projectId}
                  disabled={save.isPending}
                  onChange={(value) => {
                    if (projectId && value !== projectId) {
                      // The task plan editor clears its own tracker and reference for the new project.
                      setValues(withoutProjectChoices(type, values));
                      draft.setWatchTracker("");
                      setAttempt(0);
                    }
                    draft.chooseProject(value);
                    selectHook("");
                    setConnecting(false);
                    save.reset();
                  }}
                />
              </label>
              {issues?.project && (
                <p id={id + "-project-error"} role="alert" className="trg-error">
                  {issues.project}
                </p>
              )}
            </div>
          )}
          <div className="trg-name-field">
            <label htmlFor={`${id}-name`}>
              Name
              <input
                id={`${id}-name`}
                value={shownName}
                readOnly={Boolean(trigger)}
                aria-invalid={nameError}
                aria-describedby={nameError ? id + "-name-error" : named ? undefined : `${id}-name-hint`}
                data-auto={named ? undefined : ""}
                onChange={(event) => {
                  draft.setNamed(true);
                  draft.setName(event.target.value);
                }}
                maxLength={nameLimit}
                placeholder="Name your trigger"
              />
            </label>
            {!named && (
              <span id={`${id}-name-hint`} className="trg-sr">
                Suggested from the conditions until you edit it.
              </span>
            )}
            {nameError && (
              <p className="trg-error" role="alert" id={id + "-name-error"}>
                {label ? "Use visible characters for the trigger name." : "Enter a trigger name."}
              </p>
            )}
          </div>
        </div>
        <WhenClause
          locked={locked}
          type={type}
          onType={(next) => {
            draft.setType(next);
            selectHook("");
            setConnecting(false);
            setValues(next === "cron.tick" ? { cron: "0 9 * * 1", timeZone: localZone() } : {});
            setAttempt(0);
            draft.setWatchTracker("");
            draft.setPlan(next ? initialPlan(next) : null);
            save.reset();
          }}
          projectId={projectId}
          values={values}
          onValues={setValues}
          invalid={invalid}
          disabled={save.isPending}
          issues={issues}
          access={access}
          origins={origins}
          webhookId={webhookId}
          selected={selected}
          onPick={({ hook, config: scope }: Origin) => {
            bind(hook.id, scope);
            save.reset();
          }}
          onConnect={() => setConnecting(true)}
          unmapped={check.unmapped}
          overlapping={overlapping}
          schedule={schedule}
          watchTracker={draft.watchTracker}
          onWatchTracker={draft.setWatchTracker}
        />
        {type && (
          <>
            <TaskPlanEditor
              unavailable={unavailable}
              example={example?.outputs ?? null}
              key={type}
              type={type}
              projectId={projectId}
              value={plan}
              bearer={bearer}
              advanced={
                <>
                  {template && (
                    <p>
                      Template {template.id} (version {template.version})
                    </p>
                  )}
                  <p>
                    CLI name <code>{trigger?.name ?? slug}</code>
                  </p>
                  <p>Recorded event fields</p>
                  <div className="trg-field-list">
                    {eventFields(type).map((field) => (
                      <code key={field}>{field}</code>
                    ))}
                  </div>
                </>
              }
              onChange={draft.setPlan}
              disabled={save.isPending}
              errors={attempt ? errors : {}}
              presetError={issues?.preset}
              onDefaultTracker={(trackerId) =>
                setBaseline((original) =>
                  original.projectId === projectId && original.plan && !original.plan.trackerId
                    ? { ...original, plan: { ...original.plan, trackerId } }
                    : original,
                )
              }
            />
            {plan && <TaskExample type={type} task={example?.task} />}
          </>
        )}
        {trigger && type && (
          <RevisionPreview
            trigger={trigger}
            type={type}
            config={config}
            webhookId={webhookId}
            hooks={hooks.data}
            affected={affected}
          />
        )}
        {save.error && <Failure error={save.error} fallback="Could not save the trigger." />}
        {isConflict(save.error) && trigger && !missing && (
          <Button onClick={() => reload.mutate(trigger.id)} disabled={reload.isPending}>
            Reload current revision
          </Button>
        )}
        {reload.error && <Failure error={reload.error} fallback="Could not reload the current revision." />}
        {missing && <p role="alert">This trigger was removed. Your changes are still shown above.</p>}
        {issues?.review && (
          <p className="trg-error" role="alert" data-field-error tabIndex={-1}>
            {issues.review}
          </p>
        )}
        <div className="trg-actions trg-save">
          <Button
            tone="primary"
            type="submit"
            disabled={
              previewing ||
              save.error?.message === "template_changed" ||
              save.isPending ||
              reload.isPending ||
              isConflict(save.error) ||
              missing
            }
          >
            {trigger ? "Save disabled revision" : "Save disabled draft"}
          </Button>
          <Button onClick={onCancel} disabled={save.isPending}>
            Cancel
          </Button>
          <span className="trg-muted">Enable separately after testing.</span>
        </div>
      </form>
      {connecting && external(type) && project && (
        <ConnectDialog
          type={type}
          project={project}
          projects={projects}
          initial={values}
          onBind={bind}
          onClose={() => setConnecting(false)}
        />
      )}
    </div>
  );
}
