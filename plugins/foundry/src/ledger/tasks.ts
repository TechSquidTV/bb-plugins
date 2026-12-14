import type Database from "better-sqlite3";
import { taskPlan, taskReceipt, type TaskPlan, type TaskReceipt } from "../core/tasks";
import type { TaskSummary } from "../core/views";
import type { TaskRecords } from "../ports";

export type PlanFields = { mode: TaskPlan["mode"] | null; agent: number };
export const planFields = "json_extract(p.plan, '$.mode') AS mode, json_type(p.plan, '$.agent') IS NOT NULL AS agent";

export function planSummary({ mode, agent }: PlanFields): TaskSummary {
  return mode ? { taskMode: mode, ...(agent && { runsAgent: true as const }) } : {};
}

const parseReceipt = (value: string) => taskReceipt.parse(JSON.parse(value));

/** Task plans, receipts and automatic budgets, keyed by trigger revisions and firing positions. */
export function createTaskRecords(db: Database.Database): TaskRecords {
  const getPlan = db.prepare<[string, number], { plan: string }>(
    "SELECT plan FROM trigger_plans WHERE triggerId = ? AND revision = ?",
  );
  const insertPlan = db.prepare<[string, number, string]>("INSERT INTO trigger_plans VALUES (?, ?, ?)");
  const modes = db.prepare<[string], { triggerId: string } & PlanFields>(`
    SELECT p.triggerId, ${planFields} FROM json_each(?) ids
    JOIN triggers t ON t.id = ids.value JOIN trigger_plans p ON t.id = p.triggerId AND t.revision = p.revision
  `);
  const receipts = db.prepare<[string, string], { eventId: string; receipt: string | null } & PlanFields>(`
    SELECT e.eventId, r.receipt, ${planFields}
    FROM trigger_decisions d JOIN trigger_events e ON e.seq = d.eventSeq
    LEFT JOIN trigger_receipts r ON r.seq = d.firingSeq
    LEFT JOIN trigger_plans p ON p.triggerId = d.triggerId AND p.revision = d.revision
    WHERE d.triggerId = ? AND e.eventId IN (SELECT value FROM json_each(?)) AND d.firingSeq IS NOT NULL
  `);
  const firing = db.prepare<[string, string, string], { seq: number; queued: number | null; receipt: string | null }>(`
    SELECT d.firingSeq AS seq, r.receipt, r.queued
    FROM trigger_events e JOIN trigger_decisions d ON d.eventSeq = e.seq
    LEFT JOIN trigger_receipts r ON r.seq = d.firingSeq
    WHERE e.projectId = ? AND e.eventId = ? AND d.triggerId = ? AND d.firingSeq IS NOT NULL
  `);
  const write = db.prepare<[number, string]>(`INSERT INTO trigger_receipts (seq, receipt) VALUES (?, ?)
    ON CONFLICT (seq) DO UPDATE SET receipt = excluded.receipt, queued = 0`);
  const next = db.prepare<
    [],
    { seq: number; projectId: string; eventId: string; triggerId: string; revision: number }
  >(`
    SELECT r.seq, e.projectId, e.eventId, d.triggerId, d.revision FROM trigger_receipts r
    JOIN trigger_decisions d ON d.firingSeq = r.seq JOIN trigger_events e ON e.seq = d.eventSeq
    WHERE r.queued = 1 ORDER BY r.seq LIMIT 1
  `);
  const cancelQueued = db.prepare<[string, string | null, string | null]>(`
    UPDATE trigger_receipts SET receipt = ?, queued = 0 WHERE queued = 1 AND
      (? IS NULL OR seq IN (SELECT firingSeq FROM trigger_decisions WHERE triggerId = ?))
  `);
  const cancelOne = db.prepare<[string, number]>(
    "UPDATE trigger_receipts SET receipt = ?, queued = 0 WHERE seq = ? AND queued = 1",
  );
  const markUncertain = db.prepare(`UPDATE trigger_receipts SET receipt = json_set(receipt, '$.state', 'uncertain')
    WHERE queued = 0 AND json_extract(receipt, '$.state') = 'pending'`);
  const markDispatchUncertain = db.prepare(`UPDATE trigger_receipts
    SET receipt = json_set(receipt, '$.dispatch', 'uncertain') WHERE json_extract(receipt, '$.dispatch') = 'pending'`);
  const expireBudget = db.prepare<[number]>("DELETE FROM trigger_action_budget WHERE hour < ?");
  const used = db.prepare<[string], { used: number }>("SELECT used FROM trigger_action_budget WHERE bucket = ?");
  const increment = db.prepare<[string, number]>(`INSERT INTO trigger_action_budget VALUES (?, ?, 1)
    ON CONFLICT (bucket) DO UPDATE SET used = used + 1`);

  return {
    plan(triggerId, revision) {
      const row = getPlan.get(triggerId, revision);
      return row ? taskPlan.parse(JSON.parse(row.plan)) : null;
    },
    savePlan: (triggerId, revision, plan) => void insertPlan.run(triggerId, revision, JSON.stringify(plan)),
    modes: (ids) => new Map(modes.all(JSON.stringify(ids)).map((row) => [row.triggerId, planSummary(row)])),
    receipts(triggerId, eventIds) {
      return new Map(
        receipts
          .all(triggerId, JSON.stringify(eventIds))
          .map(({ eventId, receipt, ...fields }) => [
            eventId,
            { summary: planSummary(fields), receipt: receipt ? parseReceipt(receipt) : null },
          ]),
      );
    },
    firing(projectId, eventId, triggerId) {
      const row = firing.get(projectId, eventId, triggerId);
      return row && { seq: row.seq, queued: row.queued === 1, receipt: row.receipt ? parseReceipt(row.receipt) : null };
    },
    write: (seq: number, receipt: TaskReceipt) => void write.run(seq, JSON.stringify(receipt)),
    next: () => next.get(),
    cancel(receipt, triggerId = null) {
      cancelQueued.run(JSON.stringify(receipt), triggerId, triggerId);
    },
    cancelOne: (seq, receipt) => void cancelOne.run(JSON.stringify(receipt), seq),
    markUncertain() {
      markUncertain.run();
      markDispatchUncertain.run();
    },
    reserveBudget(triggerId, limits) {
      const hour = Math.floor(Date.now() / 3600000);
      expireBudget.run(hour);
      if ((used.get("installation")?.used ?? 0) >= limits.installation) return "installation";
      if ((used.get(triggerId)?.used ?? 0) >= limits.trigger) return "trigger";
      increment.run("installation", hour);
      increment.run(triggerId, hour);
      return undefined;
    },
  };
}
