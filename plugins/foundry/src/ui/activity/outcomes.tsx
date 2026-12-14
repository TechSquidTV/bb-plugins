import { Markdown, useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { PresetPicker, pinnedPreset, usePresets } from "../tasks/presets";
import { useMutation } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import type { Preset } from "../../core/preset";
import type { GeneratedTask } from "../../core/template";
import { managementContract } from "../../management-contract";
import type { TaskPlan, TaskReceipt, TaskRef } from "../../core/tasks";
import type { Trigger } from "../../core/model";
import type { ActivityItem } from "../../core/views";
import { Button } from "bb-plugins-ui";
import { Confirm } from "../shared/dialog";
import { Failure } from "../shared/failure";
import { DisclosureChevron, IconLabel } from "../shared/icon";
import { queries, refreshProject } from "../data/queries";
import { GeneratedPreview, previewTask } from "../tasks/generated-task";

import "./activity.css";

const taskState: Record<TaskReceipt["state"], string> = {
  pending: "Task creation pending",
  uncertain: "Task outcome unknown",
  blocked: "Task not created",
  created: "Task created",
  dismissed: "Review dismissed",
};
const dispatchState: Record<NonNullable<TaskReceipt["dispatch"]>, string> = {
  pending: "Agent start pending",
  uncertain: "Agent start unknown",
  started: "Agent started",
};
export function TaskLink({ task }: { task: TaskRef }) {
  // toPluginPanel is scoped to Foundry. Use the Tasks panel's own deep link.
  return (
    <a
      className="trg-link"
      title={`Open ${task.key} in Tasks`}
      href={`/plugins/tasks/tasks/task/${encodeURIComponent(task.key)}`}
    >
      {task.key}
    </a>
  );
}

/** What happened after the firing. A firing never implies a task, and a task never implies completed work. */
function TaskOutcome({
  receipt,
  agentSkipped = false,
  awaiting,
  closed = null,
}: {
  receipt: TaskReceipt | undefined;
  agentSkipped?: boolean;
  awaiting: boolean;
  closed?: string | null;
}) {
  const navigate = useBbNavigate();
  if (!receipt) {
    if (awaiting)
      return (
        <p className="trg-outcome" data-state="awaiting">
          <IconLabel name="ListTodo">Task awaits your review</IconLabel>
        </p>
      );
    return closed ? (
      <p className="trg-outcome" data-state="closed">
        <IconLabel name="ListTodo">Review closed</IconLabel>
        <span>{closed} Read only.</span>
      </p>
    ) : null;
  }
  const uncertain = receipt.state === "uncertain" || receipt.dispatch === "uncertain";
  return (
    <p className="trg-outcome" data-state={receipt.state}>
      <IconLabel name="ListTodo">
        {receipt.task && <TaskLink task={receipt.task} />}
        <span>{receipt.task && receipt.state === "created" ? "Created" : taskState[receipt.state]}</span>
      </IconLabel>
      {receipt.limit && <span>Hourly {receipt.limit} limit reached.</span>}
      {closed && <span>{closed} Read only.</span>}
      {receipt.dispatch && <span data-dispatch={receipt.dispatch}>{dispatchState[receipt.dispatch]}</span>}
      {agentSkipped && (
        <span className="trg-outcome-note" data-dispatch="skipped">
          Agent did not start. Check the task and preset in Tasks.
        </span>
      )}
      {receipt.threadId && (
        <Button
          tone="ghost"
          className="trg-link"
          title="Open agent thread"
          onClick={() => {
            if (receipt.threadId) navigate.toThread(receipt.threadId);
          }}
        >
          Thread
        </Button>
      )}
      {uncertain && <span className="trg-outcome-note">Check Tasks before taking further action.</span>}
    </p>
  );
}

/** A firing that is retained, from the current revision of an enabled trigger, while capture runs. */
function isActionable(trigger: Trigger, item: ActivityItem, paused: boolean) {
  return closedReason(trigger, item, paused) === null && item.reason === "matched" && item.firingId !== null;
}

/** Why a firing can no longer be acted on, or null while it can. */
function closedReason(trigger: Trigger, item: ActivityItem, paused: boolean) {
  if (paused) return "Recording is paused.";
  if (!trigger.enabled) return "The trigger is disabled.";
  if (item.revision !== trigger.revision) return "From an earlier revision.";
  if (item.data === null || item.occurredAt === null) return "The event data expired.";
  return null;
}

/**
 * Where a firing stands in review. Open reviews can be created, edited or dismissed. A closed review
 * stays read-only with its reason. Automatic plans never enter review, so their approval stays at activation.
 */
function reviewState(
  trigger: Trigger,
  item: ActivityItem,
  plan: TaskPlan | null | undefined,
  paused: boolean,
): { kind: "none" } | { kind: "open" } | { kind: "closed"; reason: string } {
  const receipt = item.receipt;
  const mode = item.revision === trigger.revision ? plan?.mode : item.taskMode;
  const pending =
    mode &&
    item.reason === "matched" &&
    item.firingId !== null &&
    (receipt ? receipt.state === "blocked" : mode === "review");
  if (!pending) return { kind: "none" };
  const reason = closedReason(trigger, item, paused);
  return reason ? { kind: "closed", reason } : { kind: "open" };
}

type DeliveryProps = {
  trigger: Trigger;
  item: ActivityItem;
  plan: TaskPlan | null | undefined;
  paused: boolean;
  announce?: ((message: string) => void) | undefined;
};

/** Keep decisions, task writes and agent starts distinct. Only mount review forms on demand in the feed. */
export function Delivery({ compact, ...props }: DeliveryProps & { compact: boolean }) {
  const { trigger, item, plan, paused } = props;
  const [expanded, setExpanded] = useState<boolean>();
  const review = reviewState(trigger, item, plan, paused);
  const receipt = item.receipt;
  const task =
    receipt?.state === "created" && receipt.dispatch === null && isActionable(trigger, item, paused)
      ? receipt.task
      : null;
  const [dispatching, setDispatching] = useState(false);
  const current = item.revision === trigger.revision;
  const expectedAgent = current ? plan?.agent : item.runsAgent;
  const recorded = !receipt && item.reason === "matched" && !(current ? plan : item.taskMode);
  const toggle = compact && review.kind === "open";
  const visible = !toggle || expanded === true;
  return (
    <>
      <div className="trg-delivery">
        {recorded ? (
          <span className="trg-muted">Recorded only</span>
        ) : (
          <TaskOutcome
            agentSkipped={Boolean(expectedAgent && receipt?.state === "created" && receipt.dispatch === null)}
            receipt={receipt}
            awaiting={review.kind === "open" && !receipt}
            closed={review.kind === "closed" ? review.reason : null}
          />
        )}
        {toggle && (
          <Button tone="ghost" aria-expanded={expanded === true} onClick={() => setExpanded(!expanded)}>
            <DisclosureChevron />
            {expanded ? "Hide proposal" : "Review task"}
          </Button>
        )}
        {task && (
          <Button tone="ghost" onClick={() => setDispatching(true)}>
            <IconLabel name="Play">Start agent</IconLabel>
          </Button>
        )}
        {dispatching && task && (
          <Dispatch trigger={trigger} item={item} task={task} onClose={() => setDispatching(false)} />
        )}
      </div>
      {review.kind === "open" && (visible || expanded !== undefined) && (
        <div className="trg-review-card" hidden={!visible}>
          <TaskActions {...props} />
        </div>
      )}
    </>
  );
}

function Dispatch({
  trigger,
  item,
  task,
  onClose,
}: {
  trigger: Trigger;
  item: ActivityItem;
  task: TaskRef;
  onClose: () => void;
}) {
  const { projectId, id: triggerId, revision } = trigger;
  const rpc = useRpc<typeof managementContract>();
  const [agent, setAgent] = useState<TaskPlan["agent"]>();
  const presets = usePresets();
  const preset = pinnedPreset(presets.data, agent);
  const dispatch = useMutation(
    {
      mutationFn: (chosen: Preset) =>
        rpc.call("tasks.dispatch", {
          projectId,
          triggerId,
          revision,
          eventId: item.eventId,
          confirm: true,
          presetId: chosen.id,
          fingerprint: chosen.fingerprint,
        }),
      onSettled: () => refreshProject(projectId),
      onSuccess: onClose,
    },
    queries,
  );
  return (
    <Confirm
      title={`Start an agent for ${task.key}?`}
      label="Start agent"
      disabled={!preset}
      pending={dispatch.isPending}
      error={dispatch.error}
      onClose={onClose}
      onConfirm={() => {
        if (preset) dispatch.mutate(preset);
      }}
    >
      <div className="trg-stack">
        <p>Starts one agent thread with the chosen Tasks preset. Nothing starts until you confirm.</p>
        <PresetPicker
          label="Preset"
          projectId={projectId}
          presets={presets}
          agent={agent}
          disabled={dispatch.isPending}
          onSelect={setAgent}
        />
        {!preset && <p className="trg-muted">Select a preset to start the agent.</p>}
      </div>
    </Confirm>
  );
}

const override = managementContract["tasks.create"].input.shape.override.unwrap();

function TaskEditor({
  initial,
  pending,
  onCreate,
  onCancel,
}: {
  initial: GeneratedTask;
  pending: boolean;
  onCreate: (task: GeneratedTask) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const parsed = override.safeParse({ title: title.trim(), description });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (parsed.success) onCreate(parsed.data);
  };
  return (
    <form className="trg-task-editor" aria-label="Edit task before creating" onSubmit={submit}>
      <label htmlFor={`${id}-title`}>Title</label>
      <input
        id={`${id}-title`}
        value={title}
        maxLength={160}
        required
        disabled={pending}
        aria-invalid={!parsed.success || undefined}
        onChange={(event) => setTitle(event.target.value.replace(/[\r\n]+/g, " "))}
      />
      <div className="trg-task-editor-head">
        <label htmlFor={`${id}-description`}>Description</label>
        <span className="trg-segmented" role="group" aria-label="Description view">
          <Button tone="ghost" aria-pressed={mode === "write"} onClick={() => setMode("write")}>
            Markdown
          </Button>
          <Button tone="ghost" aria-pressed={mode === "preview"} onClick={() => setMode("preview")}>
            Preview
          </Button>
        </span>
      </div>
      {mode === "write" ? (
        <textarea
          id={`${id}-description`}
          value={description}
          maxLength={6000}
          rows={8}
          disabled={pending}
          aria-describedby={`${id}-note`}
          onChange={(event) => setDescription(event.target.value)}
        />
      ) : (
        <div className="trg-generated trg-task-preview" role="region" tabIndex={0} aria-label="Description preview">
          <Markdown content={description} />
        </div>
      )}
      <p className="trg-muted" id={`${id}-note`}>
        Plain text or Markdown. These edits apply to this task only. The trigger&apos;s template is unchanged.
      </p>
      {!parsed.success && (
        <p className="trg-error" role="alert">
          Enter a single-line title of up to 160 characters and a description of up to 6,000.
        </p>
      )}
      <div className="trg-actions">
        <Button tone="primary" type="submit" disabled={pending || !parsed.success}>
          <IconLabel name="Plus">{pending ? "Creating…" : "Create task"}</IconLabel>
        </Button>
        <Button onClick={onCancel} disabled={pending}>
          Discard edits
        </Button>
      </div>
    </form>
  );
}

/** Create, edit or dismiss one eligible proposal. Manual retries never dispatch an agent. */
function TaskActions({ trigger, item, plan, announce }: DeliveryProps) {
  const { projectId, id: triggerId, revision } = trigger;
  const rpc = useRpc<typeof managementContract>();
  const [open, setOpen] = useState<"edit" | "dismiss" | null>(null);
  const operation = { projectId, triggerId, revision, eventId: item.eventId, confirm: true } as const;
  const create = useMutation(
    {
      mutationFn: (edited: GeneratedTask | null) =>
        rpc.call("tasks.create", { ...operation, ...(edited ? { override: edited } : {}) }),
      onSettled: () => refreshProject(projectId),
      onSuccess: (receipt) => {
        setOpen(null);
        announce?.(receipt.task ? `Created ${receipt.task.key}.` : taskState[receipt.state] + ".");
      },
    },
    queries,
  );
  const dismiss = useMutation(
    {
      mutationFn: () => rpc.call("tasks.dismiss", operation),
      onSettled: () => refreshProject(projectId),
      onSuccess: () => {
        setOpen(null);
        announce?.("Review dismissed. No task was created.");
      },
    },
    queries,
  );
  const receipt = item.receipt;
  const generated =
    plan && item.data && item.occurredAt
      ? previewTask(plan, trigger, {
          id: item.eventId,
          type: trigger.type,
          data: item.data,
          occurredAt: item.occurredAt,
          subject: item.subject,
        })
      : null;
  const busy = create.isPending || dismiss.isPending;
  const retry = receipt?.state === "blocked";
  return (
    <div className="trg-stack">
      {open !== "edit" && (
        <section className="trg-proposal" aria-label="Proposed task">
          {generated ? (
            <GeneratedPreview task={generated} className="trg-task-preview" />
          ) : (
            <p role="alert">
              Could not generate this task. Check the template and retained event, or edit it before creating.
            </p>
          )}
          <p className="trg-muted">Sends the displayed title and description to Tasks. No agent starts.</p>
          {create.error && <Failure error={create.error} fallback="The task could not be created." />}
          <div className="trg-actions">
            <Button tone="primary" disabled={busy || !generated} onClick={() => create.mutate(null)}>
              <IconLabel name="Plus">{create.isPending ? "Creating…" : retry ? "Retry task" : "Create task"}</IconLabel>
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                create.reset();
                setOpen("edit");
              }}
            >
              <IconLabel name="Pencil">Edit before creating</IconLabel>
            </Button>
            <Button tone="ghost" disabled={busy} onClick={() => setOpen("dismiss")}>
              <IconLabel name="X">Dismiss</IconLabel>
            </Button>
          </div>
        </section>
      )}
      {open === "edit" && (
        <>
          <TaskEditor
            initial={generated ?? { title: "", description: "" }}
            pending={create.isPending}
            onCreate={(edited) => create.mutate(edited)}
            onCancel={() => {
              create.reset();
              setOpen(null);
            }}
          />
          {create.error && <Failure error={create.error} fallback="The task could not be created." />}
        </>
      )}
      {open === "dismiss" && (
        <Confirm
          title="Dismiss this review?"
          label="Dismiss"
          danger
          pending={dismiss.isPending}
          error={dismiss.error}
          onConfirm={() => dismiss.mutate()}
          onClose={() => {
            dismiss.reset();
            setOpen(null);
          }}
        >
          <p>
            No task is created for this firing. The firing and its evidence stay in Activity. You cannot reopen a
            dismissed review.
          </p>
        </Confirm>
      )}
    </div>
  );
}
