import { renderTask, type GeneratedTask } from "../core/template";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { TriggerError } from "../core/errors";
import type { Trigger } from "../core/model";
import { pendingReceipt, samePlan, taskPlan, type TaskPlan, type TaskReceipt } from "../core/tasks";
import type { ActivityItem } from "../core/views";
import { managementContract, type ManagementInput, type TaskOperation } from "../management-contract";
import type { Ledger, TaskActions, WebhookStore } from "../ports";
import { requireProject } from "../project";
import { createTaskGateway } from "./gateway";
import { actionSpan, type ActionSpan } from "../core/otel";

type Target = Pick<TaskOperation, "projectId" | "triggerId" | "revision" | "eventId">;
const blocked = { ...pendingReceipt, state: "blocked" } as const;
/** Automatic task creations allowed per UTC hour. */
const automaticLimits = { installation: 50, trigger: 10 };
function ineligible(): never {
  throw new TriggerError("task_ineligible");
}
/** Keep an expected refusal. Any other failure, such as a Tasks transport error, is never shown. */
function expected(error: unknown) {
  return error instanceof TriggerError ? error : new TriggerError("tasks_unavailable");
}

/** Task creation is a separate consumer. Only an explicitly approved plan can enqueue a match. */
export function createTaskActions(
  bb: BbPluginApi,
  ledger: Ledger,
  changed: () => void,
  trace: (firingSeq: number, span: ActionSpan) => void,
  hooks: Pick<WebhookStore, "check">,
): TaskActions {
  const gateway = createTaskGateway(bb);
  const records = ledger.tasks;
  // Unlike a write already sent to Tasks, unsent work is safe to cancel. Never replay
  // queued items on load, resume or re-enable, including a pause during async lookup.
  const inFlight = new Map<number, string>();
  function cancel(triggerId: string | null = null) {
    records.cancel(blocked, triggerId);
    for (const [seq, id] of inFlight) if (!triggerId || triggerId === id) inFlight.delete(seq);
  }
  cancel();
  // A crash after reserving a write leaves an ambiguous result. Never repeat that request.
  records.markUncertain();

  const planFor = (trigger: Trigger) => records.plan(trigger.id, trigger.revision);

  function eligible(input: Target) {
    const trigger = ledger.get(input.projectId, input.triggerId);
    if (trigger.revision !== input.revision) throw new TriggerError("revision_conflict");
    if (!trigger.enabled || ledger.paused()) return ineligible();
    const plan = planFor(trigger);
    const evidence = ledger.inspect(trigger.projectId, trigger.id, input.eventId);
    if (!plan || !evidence.event || !evidence.firingId || evidence.revision !== trigger.revision) return ineligible();
    const row = records.firing(trigger.projectId, input.eventId, trigger.id);
    if (!row) return ineligible();
    return { ...row, plan, trigger, event: evidence.event, firingId: evidence.firingId };
  }

  const reserve = (input: Target, kind: "create" | "automatic") =>
    ledger.atomic(() => {
      const item = eligible(input);
      const prior = item.receipt;
      if (
        kind === "automatic"
          ? !item.queued || item.plan.mode !== "automatic" || prior?.state !== "pending"
          : prior
            ? prior.state !== "blocked"
            : item.plan.mode !== "review"
      )
        return ineligible();
      if (kind === "automatic") {
        const limit = records.reserveBudget(item.trigger.id, automaticLimits);
        if (limit) {
          const receipt = { ...blocked, limit };
          records.write(item.seq, receipt);
          return { ...item, refusal: receipt };
        }
      }
      records.write(item.seq, pendingReceipt);
      return { ...item, refusal: undefined };
    });

  /** Reserve the one dispatch of a created task. Returns the receipt to restore if nothing is sent. */
  const reserveDispatch = (input: Target) =>
    ledger.atomic(() => {
      const item = eligible(input);
      const prior = item.receipt;
      if (!prior?.task || prior.state !== "created" || prior.dispatch) return ineligible();
      records.write(item.seq, { ...prior, dispatch: "pending" });
      return { ...item, receipt: prior, task: prior.task };
    });

  /** Check the project, then return the last synchronous check before a write is sent. */
  async function guard(input: Target, seq: number, trigger: Trigger, signal?: AbortSignal) {
    inFlight.set(seq, trigger.id);
    await requireProject(bb, input.projectId, signal);
    return () => {
      hooks.check(trigger, { active: true, automatic: Boolean(signal) });
      if (!inFlight.has(seq) || signal?.aborted || eligible(input).seq !== seq) return ineligible();
    };
  }

  function finish(seq: number, receipt: TaskReceipt) {
    inFlight.delete(seq);
    records.write(seq, receipt);
    changed();
    return receipt;
  }

  const dismiss = (input: TaskOperation) =>
    ledger.atomic((): TaskReceipt => {
      const { plan, receipt, seq } = eligible(input);
      if (receipt ? receipt.state !== "blocked" : plan.mode !== "review") return ineligible();
      const result: TaskReceipt = { ...pendingReceipt, state: "dismissed" };
      records.write(seq, result);
      return result;
    });

  async function create(
    input: Target & { override?: GeneratedTask | undefined },
    signal?: AbortSignal,
  ): Promise<TaskReceipt> {
    const { trigger, seq, plan, event, firingId, refusal } = reserve(input, signal ? "automatic" : "create");
    if (refusal) {
      changed();
      return refusal;
    }
    let sent = false;
    let result: TaskReceipt;
    let started = Date.now();
    try {
      const { title, description } = input.override ?? renderTask(plan, trigger, event);
      const beforeSend = await guard(input, seq, trigger, signal);
      const task = await gateway.create(input.projectId, { ...plan, title }, description, () => {
        beforeSend();
        sent = true;
        started = Date.now();
      });
      result = { ...pendingReceipt, state: "created", task };
    } catch {
      result = { ...pendingReceipt, state: sent ? "uncertain" : "blocked" };
    }
    if (sent)
      trace(
        seq,
        actionSpan(firingId, "create task", started, Date.now(), result.state === "created", {
          "foundry.task.outcome": result.state,
          ...(result.task && { "foundry.task.key": result.task.key }),
        }),
      );
    const agent = signal && result.task && inFlight.has(seq) && !signal.aborted ? plan.agent : undefined;
    finish(seq, result);
    if (agent) {
      // Only a fresh automatic creation may chain into dispatch. Manual retries never do.
      try {
        return await dispatch(
          {
            projectId: input.projectId,
            triggerId: input.triggerId,
            revision: input.revision,
            eventId: input.eventId,
            presetId: agent.id,
            fingerprint: agent.fingerprint,
          },
          signal,
        );
      } catch {
        // Preflight refused. The created task remains available for manual delegation.
        return result;
      }
    }
    return result;
  }

  async function dispatch(
    request: Omit<ManagementInput<"tasks.dispatch">, "confirm">,
    signal?: AbortSignal,
  ): Promise<TaskReceipt> {
    const { seq, receipt, task, plan, trigger, firingId } = reserveDispatch(request);
    let sent = false;
    let threadId;
    let started = Date.now();
    const span = (outcome: "started" | "uncertain", thread?: string) =>
      trace(
        seq,
        actionSpan(firingId, "start agent", started, Date.now(), outcome === "started", {
          "foundry.task.key": task.key,
          "foundry.preset.id": request.presetId,
          "foundry.dispatch.outcome": outcome,
          ...(thread && { "gen_ai.conversation.id": thread }),
        }),
      );
    try {
      const beforeSend = await guard(request, seq, trigger, signal);
      threadId = await gateway.dispatch(
        request.projectId,
        plan.trackerId,
        task,
        request.presetId,
        request.fingerprint,
        () => {
          beforeSend();
          sent = true;
          started = Date.now();
        },
      );
    } catch (error) {
      if (!sent) {
        finish(seq, receipt);
        throw expected(error);
      }
      span("uncertain");
      return finish(seq, { ...receipt, dispatch: "uncertain" });
    }
    span("started", threadId);
    return finish(seq, { ...receipt, dispatch: "started", threadId });
  }

  // One event-driven consumer per installation. A burst coalesces into one wake-up.
  let wake = () => {};
  bb.background.service("task-delivery", {
    async start(signal) {
      if (signal.aborted) return;
      let resume: (() => void) | undefined;
      const notify = () => resume?.();
      wake = notify;
      signal.addEventListener("abort", notify, { once: true });
      try {
        while (!signal.aborted) {
          const row = records.next();
          if (!row) {
            await new Promise<void>((resolve) => {
              resume = resolve;
            });
            resume = undefined;
            continue;
          }
          try {
            await create(row, signal);
          } catch {
            // Invalidated before reservation. Do not wake or retry this firing on resume.
            records.cancelOne(row.seq, blocked);
          }
        }
      } finally {
        signal.removeEventListener("abort", notify);
        if (wake === notify) wake = () => {};
      }
    },
  });

  async function directory<T>(load: () => Promise<T>): Promise<T> {
    try {
      return await load();
    } catch (error) {
      throw expected(error);
    }
  }

  return {
    cancel,
    wake: () => wake(),
    projects: (projectId: string) => directory(() => gateway.projects(projectId)),
    search: (input) => directory(() => gateway.search(input)),
    presets: () => directory(gateway.presets),
    dispatch: (input) => dispatch(managementContract["tasks.dispatch"].input.parse(input)),
    dismiss(input: TaskOperation) {
      const result = dismiss(managementContract["tasks.dismiss"].input.parse(input));
      changed();
      return result;
    },
    create: (input) => create(managementContract["tasks.create"].input.parse(input)),
    planFor,
    async validate(projectId, plan) {
      if (!plan) return;
      await directory(() => gateway.validate(projectId, taskPlan.parse(plan)));
    },
    save(trigger: Trigger, plan: TaskPlan | null) {
      const prior = planFor(trigger);
      if (prior || trigger.enabled) {
        if (!samePlan(prior, plan)) throw new TriggerError("plan_conflict");
      } else if (plan) records.savePlan(trigger.id, trigger.revision, plan);
      return trigger;
    },
    modes: (ids: string[]) => records.modes(ids),
    withReceipts(triggerId: string, items: ActivityItem[], includePlanMode: boolean) {
      const byEvent = records.receipts(
        triggerId,
        items.map((item) => item.eventId),
      );
      return items.map((item) => {
        const row = byEvent.get(item.eventId);
        return {
          ...item,
          ...(includePlanMode && row?.summary),
          ...(row?.receipt && { receipt: row.receipt }),
        };
      });
    },
  };
}
