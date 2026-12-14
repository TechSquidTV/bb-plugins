import { Disclosure } from "../shared/disclosure";
import { unmappedFields } from "../../core/webhooks";
import { useHealth } from "../webhooks/health";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { usePresets, pinnedPreset, PresetDetails } from "../tasks/presets";
import { useLayoutEffect, useRef, useState } from "react";
import type { Trigger } from "../../core/model";
import { exampleEvent, resolveOutputs } from "../../core/outputs";
import type { managementContract } from "../../management-contract";
import { taskPlan, type TaskPlan } from "../../core/tasks";
import { Activity } from "../activity/activity";
import { Button } from "bb-plugins-ui";
import { Confirm } from "../shared/dialog";
import { CopyId } from "../shared/copy";
import { Failure, isConflict } from "../shared/failure";
import { IconLabel } from "../shared/icon";
import { Time } from "../shared/time";
import { external, providerFor } from "../../core/sources";
import { TriggerForm } from "./form/trigger-form";
import { ConnectionStatus } from "./connection-status";
import { initialPlan } from "./suggestions";
import { ProviderName } from "./provider-select";
import { Preview } from "./preview";
import { queries, refreshProject, useDetail, useTrackers, type Project } from "../data/queries";
import type { Route } from "../data/routes";
import { ScheduleTimes } from "../schedule/schedule-preview";
import { scheduleWithZone } from "../schedule/cron";
import { conditionText, SourceIcon } from "./source";
import { Subscribers } from "./subscribers";
import { TaskPlanSummary } from "../tasks/task-plan";
import { TemplateExample, TemplateText } from "../tasks/template/template-text";
import { StatusBadge } from "../shared/status-badge";
import { plural } from "../shared/text";
import { stateOf, triggerStates, triggerTitle } from "./trigger-state";
import { QueryStatus } from "../shared/query-status";

import { BindingEditor } from "../workers/binding";
function Condition({ trigger }: { trigger: Trigger }) {
  if (trigger.type === "cron.tick") return scheduleWithZone(trigger.config.cron, trigger.config.timeZone);
  if ((trigger.type === "bb.thread.created" || trigger.type === "bb.thread.failed") && trigger.config.providerId) {
    const { providerId, ...config } = trigger.config;
    return (
      <>
        {conditionText({ type: trigger.type, config })} with <ProviderName id={providerId} />
      </>
    );
  }
  return <>{conditionText(trigger)}</>;
}

/** Leads with the effect of a match. The full plan and instructions sit under Details. */
function ThenSummary({
  plan,
  projectId,
  readers,
  type,
}: {
  type: Trigger["type"];
  plan: TaskPlan | null | undefined;
  projectId: string;
  readers: number;
}) {
  const trackers = useTrackers(projectId, Boolean(plan));
  if (!plan) {
    return <p>Record the match{readers > 0 ? ` and share it with ${plural(readers, "plugin")}` : ""}</p>;
  }
  const tracker = trackers.data?.find(({ id }) => id === plan.trackerId);
  return (
    <p>
      Create task{" "}
      <strong>
        <TemplateText type={type} value={plan.title} />
      </strong>
      {tracker && <> in {tracker.name}</>}{" "}
      <span className="trg-muted">
        {plan.agent
          ? "and run preset " + plan.agent.id
          : plan.mode === "automatic"
            ? "automatically"
            : "after your review"}
      </span>
    </p>
  );
}

function MoreActions({
  onArchive,
  onDiscard,
  onDuplicate,
}: {
  onArchive: (() => void) | null;
  onDiscard: (() => void) | null;
  onDuplicate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    button.current?.focus();
  }
  return (
    <div
      className="trg-more"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <Button
        ref={button}
        aria-label="More actions"
        title="More actions"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <IconLabel name="MoreHorizontal">{null}</IconLabel>
      </Button>
      {open && (
        <div className="trg-more-options" role="group" aria-label="Trigger actions">
          <Button
            tone="ghost"
            onClick={() => {
              close();
              onDuplicate();
            }}
          >
            <IconLabel name="Copy">Duplicate</IconLabel>
          </Button>
          {onArchive && (
            <Button
              tone="ghost"
              onClick={() => {
                close();
                onArchive();
              }}
            >
              <IconLabel name="Archive">Archive</IconLabel>
            </Button>
          )}
          {onDiscard && (
            <Button
              tone="ghost"
              onClick={() => {
                close();
                onDiscard();
              }}
            >
              Discard draft
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function TriggerDetail({
  project,
  projects,
  route,
  open,
  onSave,
  notify,
}: {
  projects: Project[];
  project: Project;
  route: Extract<Route, { kind: "detail" }>;
  open: (suffix?: string) => void;
  onSave: (trigger: Trigger) => void;
  notify: (message: string) => void;
}) {
  const rpc = useRpc<typeof managementContract>();
  const { projectId, triggerId, view } = route;
  const detail = useDetail(projectId, triggerId);
  const hooks = useHealth(detail.data?.trigger.type === "custom.webhook");
  // Inserting a variable from Test opens one unsaved edit with it. The edit form reads the plan when it
  // mounts, so the insertion lasts while that edit is open and is dropped once the view moves on.
  const [insertion, setInsertion] = useState<{ revision: number; plan: TaskPlan } | null>(null);
  const shownView = useRef(view);
  useLayoutEffect(() => {
    if (shownView.current !== view && view !== "edit") setInsertion(null);
    shownView.current = view;
  }, [view]);
  const [approval, setApproval] = useState<number | null>(null);
  const presets = usePresets(Boolean(approval && detail.data?.plan?.agent));
  const preset = pinnedPreset(presets.data, detail.data?.plan?.agent);
  const [archiving, setArchiving] = useState<Trigger | null>(null);
  const [discarding, setDiscarding] = useState<Trigger | null>(null);
  const refresh = () => {
    refreshProject(projectId);
  };
  const activate = useMutation(
    {
      mutationFn: (input: { revision: number; enabled: boolean; confirmAutomatic?: true; confirmAgent?: true }) =>
        rpc.call("manage.activation", { projectId, triggerId, ...input }),
      onSuccess: refresh,
    },
    queries,
  );
  const archive = useMutation(
    {
      mutationFn: ({ revision, archived }: Trigger) =>
        rpc.call("manage.archive", { projectId, triggerId, revision, archived: !archived }),
      onSuccess: (saved) => {
        setArchiving(null);
        refresh();
        notify(saved.archived ? "Trigger archived." : "Restored as a disabled trigger.");
        show("activity");
      },
    },
    queries,
  );
  const discard = useMutation(
    {
      mutationFn: (revision: number) => rpc.call("manage.discard", { projectId, triggerId, revision }),
      onSuccess: refresh,
    },
    queries,
  );
  const retry = () => {
    void detail.refetch();
  };
  const show = (tab: string) => open(triggerId + "/" + tab);
  const refreshRevision = () => {
    activate.reset();
    retry();
  };

  if (detail.data === undefined)
    return (
      <QueryStatus
        query={detail}
        className="trg-empty"
        loading="Loading trigger…"
        fallback="Could not load the trigger."
        retry={retry}
      />
    );
  if (!detail.data)
    return (
      <div className="trg-empty">
        <p>This trigger is missing from the selected project.</p>
        <Button onClick={retry}>Retry</Button>
      </div>
    );
  const { trigger, paused, subscriptions: readers, canDiscard, template, nextRuns, plan } = detail.data;
  const unavailable = unmappedFields(hooks.data?.find((hook) => hook.id === trigger.webhookId)?.settings.custom);
  const webhook = external(trigger.type) ? providerFor(trigger.type) : null;
  const state = stateOf(trigger, paused);
  const active = readers.filter(({ state: reader }) => reader === "active");
  const nextRun = state === "enabled" ? nextRuns?.[0] : undefined;
  const name = triggerTitle(trigger);

  if (view === "duplicate")
    return (
      <TriggerForm
        key={"copy:" + trigger.id}
        projects={projects}
        initialProject={projectId}
        duplicate={detail.data}
        onSave={onSave}
        onCancel={() => show("activity")}
      />
    );
  if (view === "edit" && !trigger.archived) {
    return (
      <TriggerForm
        projects={[project]}
        initialProject={projectId}
        detail={detail.data}
        insertedPlan={insertion?.revision === trigger.revision ? insertion.plan : undefined}
        onSave={onSave}
        onCancel={() => show("activity")}
      />
    );
  }
  function insert(token: string, target: "title" | "instructions") {
    const current = plan ?? initialPlan(trigger.type);
    if (!plan) current[target] = "";
    const text = [current[target], token].filter(Boolean).join(target === "title" ? " " : "\n");
    if (!taskPlan.shape[target].safeParse(text).success) {
      notify("The variable would exceed the field length limit. Shorten the text in Edit first.");
      return;
    }
    setInsertion({ revision: trigger.revision, plan: { ...current, [target]: text } });
    show("edit");
  }
  const example = plan
    ? resolveOutputs(trigger, exampleEvent(trigger, nextRuns?.[0] ?? new Date().toISOString(), trigger.id, unavailable))
    : null;
  return (
    <TemplateExample.Provider value={example}>
      <div className="trg-stack trg-detail-content">
        <header className="trg-detail-head">
          <div className="trg-toolbar trg-detail-title">
            <h2 className="trg-source-title" tabIndex={-1}>
              <SourceIcon type={trigger.type} />
              {name}
            </h2>
            <div className="trg-actions">
              {trigger.archived ? (
                <Button
                  onClick={() => {
                    archive.reset();
                    setArchiving(trigger);
                  }}
                >
                  Restore
                </Button>
              ) : (
                <Button
                  tone={trigger.enabled ? undefined : "primary"}
                  disabled={archive.isPending || activate.isPending || detail.isFetching || isConflict(activate.error)}
                  onClick={() =>
                    plan?.mode === "automatic" && !trigger.enabled
                      ? setApproval(trigger.revision)
                      : activate.mutate(
                          { revision: trigger.revision, enabled: !trigger.enabled },
                          {
                            onSuccess: (saved) =>
                              notify(`${triggerTitle(saved)} ${saved.enabled ? "enabled" : "disabled"}.`),
                          },
                        )
                  }
                >
                  {trigger.enabled ? "Disable" : "Enable"}
                </Button>
              )}
              {!trigger.archived && (
                <Button onClick={() => show("edit")}>
                  <IconLabel name="Edit">Edit</IconLabel>
                </Button>
              )}
              <MoreActions
                onDuplicate={() => show("duplicate")}
                onArchive={
                  trigger.archived
                    ? null
                    : () => {
                        archive.reset();
                        setArchiving(trigger);
                      }
                }
                onDiscard={
                  canDiscard
                    ? () => {
                        discard.reset();
                        setDiscarding(trigger);
                      }
                    : null
                }
              />
            </div>
          </div>
          <p className="trg-meta">
            <span className="trg-project-name">{project.name}</span>
            <StatusBadge {...triggerStates[state]} />
          </p>
          <dl className="trg-when-then">
            <dt>When</dt>
            <dd>
              <p>
                <Condition trigger={trigger} />
              </p>
              {nextRun && (
                <p className="trg-muted">
                  Next run <Time value={nextRun} />
                </p>
              )}
            </dd>
            <dt>Then</dt>
            <dd>
              <ThenSummary type={trigger.type} plan={plan} projectId={project.id} readers={active.length} />
              {!plan && (trigger.type === "github.pull_request" || trigger.type === "cron.tick") && (
                <BindingEditor trigger={trigger} />
              )}
            </dd>
          </dl>
          {trigger.type === "bb.task.changed" && (
            <p className="trg-muted">Requires a Tasks installation that publishes changes.</p>
          )}
          {webhook &&
            (trigger.webhookId ? (
              <ConnectionStatus projectId={projectId} webhook={webhook} id={trigger.webhookId} />
            ) : (
              <p role="alert">Edit this trigger to bind a webhook before enabling it.</p>
            ))}
          {activate.error && <Failure error={activate.error} fallback="Could not change the trigger state." />}
          {isConflict(activate.error) && <Button onClick={refreshRevision}>Reload current revision</Button>}
          {detail.error && <Failure error={detail.error} fallback="Could not refresh trigger details." retry={retry} />}
          <Disclosure className="trg-detail-more" label="Details">
            <dl className="trg-facts">
              <dt>Name</dt>
              <dd>
                <code>{trigger.name}</code>
              </dd>
              <dt>Revision</dt>
              <dd>{trigger.revision}</dd>
              <dt>Trigger ID</dt>
              <dd>
                <CopyId value={trigger.id} label="Trigger ID" />
              </dd>
              <dt>Conditions</dt>
              <dd>{conditionText(trigger)}</dd>
              {template && (
                <>
                  <dt>Template</dt>
                  <dd>
                    {template.id} (version {template.version})
                  </dd>
                </>
              )}
              {plan && (
                <>
                  <dt>Task</dt>
                  <dd>
                    <TaskPlanSummary type={trigger.type} plan={plan} projectId={project.id} />
                  </dd>
                  <dt>Instructions</dt>
                  <dd>
                    {plan.instructions ? (
                      <pre className="trg-instructions">
                        <TemplateText type={trigger.type} value={plan.instructions} />
                      </pre>
                    ) : (
                      "None"
                    )}
                  </dd>
                </>
              )}
            </dl>
            {trigger.type === "cron.tick" && nextRuns && (
              <ScheduleTimes times={nextRuns} timeZone={trigger.config.timeZone} />
            )}
          </Disclosure>
        </header>
        <nav className="trg-tabs trg-detail-tabs" aria-label="Trigger detail views">
          {(["activity", "test", "subscribers"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              aria-current={view === tab ? "page" : undefined}
              onClick={() => {
                if (view !== tab) show(tab);
              }}
            >
              {tab === "activity" ? "Activity" : tab === "test" ? "Test" : `Subscribers (${readers.length})`}
            </button>
          ))}
        </nav>
        {view === "test" ? (
          <Preview
            unavailable={unavailable}
            plan={plan}
            trigger={trigger}
            reload={retry}
            insert={trigger.archived ? undefined : insert}
            key={JSON.stringify([
              trigger.revision,
              trigger.enabled,
              paused,
              active.map(({ subscriptionId }) => subscriptionId).sort(),
            ])}
          />
        ) : view !== "subscribers" ? (
          <Activity plan={plan} paused={paused} trigger={trigger} readers={readers} refresh={refresh} />
        ) : (
          <Subscribers
            hasPlan={Boolean(plan)}
            trigger={trigger}
            readers={readers}
            projectName={project.name}
            notify={notify}
          />
        )}
        {archiving && (
          <Confirm
            title={archiving.archived ? "Restore trigger?" : "Archive trigger?"}
            label={archiving.archived ? "Restore" : "Archive"}
            pending={archive.isPending}
            error={archive.error}
            onClose={() => {
              setArchiving(null);
              if (isConflict(archive.error)) retry();
            }}
            onConfirm={() => archive.mutate(archiving)}
          >
            <p>
              {archiving.archived
                ? "The trigger will return to Automations disabled. Enable it separately to resume recording and reads."
                : "Archiving stops recording and plugin reads, cancels unsent tasks and hides the trigger from the default list. Retained activity stays available until it expires."}
            </p>
          </Confirm>
        )}
        {!trigger.archived && approval === trigger.revision && !trigger.enabled && plan?.mode === "automatic" && (
          <Confirm
            title={plan.agent ? "Enable automatic agent runs?" : "Enable automatic task creation?"}
            disabled={Boolean(plan.agent && (!preset || presets.isFetching || presets.isError))}
            label={plan.agent ? "Enable and run agents" : "Enable and create tasks"}
            pending={activate.isPending}
            error={activate.error}
            onClose={() => setApproval(null)}
            onConfirm={() => {
              activate.mutate(
                {
                  revision: approval,
                  enabled: true,
                  confirmAutomatic: true,
                  ...(plan.agent && { confirmAgent: true as const }),
                },
                {
                  onSuccess: () => {
                    setApproval(null);
                    notify(
                      plan.agent
                        ? "Agent runs enabled for future matches."
                        : "Automatic task creation enabled for future matches.",
                    );
                  },
                },
              );
            }}
          >
            <p>
              Every future match in {project.name} can create a separate task.{" "}
              {plan.agent ? "Each new task can start an agent automatically." : "No agent starts automatically."}
            </p>
            {plan.agent &&
              (presets.isFetching ? (
                <p>Checking preset…</p>
              ) : preset && !presets.isError ? (
                <>
                  <strong>{preset.name}</strong>
                  <PresetDetails preset={preset} projectId={projectId} />
                </>
              ) : (
                <p role="alert">Cannot verify the saved preset. Check Tasks and select a current preset in Edit.</p>
              ))}
            <TaskPlanSummary type={trigger.type} plan={plan} projectId={project.id} />
            <p>
              <TemplateText type={trigger.type} value={plan.instructions} />
            </p>
          </Confirm>
        )}
        {discarding && (
          <Confirm
            title="Discard this draft?"
            label="Discard draft"
            danger
            pending={discard.isPending}
            error={discard.error}
            onClose={() => setDiscarding(null)}
            onConfirm={() => {
              discard.mutate(discarding.revision, {
                onSuccess: () => {
                  notify(`Discarded ${triggerTitle(discarding)}.`);
                  open();
                },
              });
            }}
          >
            <p>
              This permanently removes <strong>{triggerTitle(discarding)}</strong>
              {triggerTitle(discarding) !== discarding.name && (
                <>
                  {" "}
                  (<code>{discarding.name}</code>)
                </>
              )}
              , its revisions and any recorded skips.
            </p>
          </Confirm>
        )}
      </div>
    </TemplateExample.Provider>
  );
}
