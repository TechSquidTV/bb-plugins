import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { templatePin } from "../core/catalog";
import { TriggerError } from "../core/errors";
import { eventId, firingId, triggerId } from "../core/ids";
import { compare, evaluate, type MatchReason } from "../core/match";
import { triggerName, triggerSchema, type Trigger } from "../core/model";
import { dedupeLifetime, historyLifetime, retention } from "../core/retention";
import {
  definition,
  eventSchema,
  external,
  route,
  type Definition,
  type Occurrence,
  type TriggerEvent,
} from "../core/sources";
import { taskPlan, taskReceipt } from "../core/tasks";
import { maxPageItems, type ActivityItem, type FeedCounts } from "../core/views";
import { RetentionGap, type Ledger } from "../ports";
import { createSchema } from "./schema";
import { createTaskRecords, planFields, planSummary, type PlanFields } from "./tasks";
import { createTraceRecords } from "./traces";

type TriggerRow = {
  webhookId: string | null;
  archived: 0 | 1;
  id: string;
  projectId: string;
  name: string;
  type: string;
  revision: number;
  enabled: 0 | 1;
  displayName: string | null;
  config: string;
  prunedThrough: number;
};
type EventRow = { seq: number; payload: string; duplicateCount: number };
type FiringRow = { firingSeq: number; revision: number; payload: string; eventId: string; receivedAt: number };

type ActivityRow = {
  seq: number;
  revision: number;
  reason: MatchReason;
  firingSeq: number | null;
  config: string;
  eventId: string;
  receivedAt: number;
  subject: string;
  payload: string | null;
  duplicateCount: number;
};
type SummaryRow = TriggerRow & { lastFiredAt: string | null; groupIndex: number };
type FeedScope = { projects: string; cutoff: number; type: string | null };
type FeedRow = TriggerRow &
  PlanFields &
  Omit<ActivityRow, "seq" | "revision" | "config" | "duplicateCount"> & {
    seq: number;
    historicalRevision: number;

    plan: string | null;
    receipt: string | null;
  };
type Retention = { historyBefore: number; eventsThrough: number; decisionsThrough: number };

function toActivityItem(triggerId: string, row: Omit<ActivityRow, "seq" | "config" | "duplicateCount">): ActivityItem {
  const event = row.payload === null ? null : parseEvent(row.payload);
  return {
    eventId: row.eventId,
    revision: row.revision,
    reason: row.reason,
    subject: row.subject,
    occurredAt: event?.occurredAt ?? null,
    data: event?.data ?? null,
    firingId: row.firingSeq === null ? null : firingId(triggerId, row),
  };
}

function toTrigger(row: TriggerRow): Trigger {
  const { id, projectId, name, revision, type, enabled, displayName, archived, config } = row;
  return triggerSchema.parse({
    id,
    projectId,
    name,
    revision,
    type,
    enabled: enabled === 1,
    ...(archived && { archived: true }),
    ...(row.webhookId && { webhookId: row.webhookId }),
    ...(displayName && { displayName }),
    config: JSON.parse(config) as unknown,
  });
}

/** Columns and join that read each trigger at its current revision. */
const currentFields = `t.id, t.projectId, t.name, t.displayName, t.type, t.revision, t.enabled, t.archived,
  r.webhookId, r.config, r.prunedThrough`;
const currentRevision = "JOIN trigger_revisions r ON r.triggerId = t.id AND r.revision = t.revision";

function definitionOf(type: string, config: string): Definition {
  return definition.parse({ type, config: JSON.parse(config) as unknown });
}

function parseEvent(payload: string): TriggerEvent {
  return eventSchema.parse(JSON.parse(payload));
}

function pageLimit(limit: number): number {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TriggerError("invalid_cursor");
  return Math.min(limit, maxPageItems);
}

function encodeCursor(scope: string, position: string): string {
  return Buffer.from(`${scope}:${position}`).toString("base64url");
}

function decodeCursor(scope: string, cursor: string): string {
  const position = Buffer.from(cursor, "base64url")
    .toString()
    .slice(scope.length + 1);
  if (!position || encodeCursor(scope, position) !== cursor) throw new TriggerError("invalid_cursor");
  return position;
}

function beforeSequence(scope: string, cursor: string | undefined): number {
  if (cursor === undefined) return Number.MAX_SAFE_INTEGER;
  const position = decodeCursor(scope, cursor);
  const seq = Number(position);
  if (!Number.isSafeInteger(seq) || seq < 1 || String(seq) !== position) throw new TriggerError("invalid_cursor");
  return seq;
}

/** Return one page of rows ordered by a descending sequence, with a cursor scoped to its query. */
function descending<Row>(
  scope: string,
  cursor: string | undefined,
  limit: number,
  rows: (before: number, size: number) => Row[],
  sequence: (row: Row) => number,
) {
  const size = pageLimit(limit);
  const batch = rows(beforeSequence(scope, cursor), size + 1);
  const items = batch.slice(0, size);
  const last = items.at(-1);
  return { items, nextCursor: last && batch.length > size ? encodeCursor(scope, String(sequence(last))) : null };
}

export function createLedger(db: Database.Database, changed?: (schedules: boolean) => void): Ledger {
  db.transaction(() => createSchema(db)).immediate();

  const readState = db.prepare<[], { paused: 0 | 1; tail: number }>(
    "SELECT paused, tail FROM trigger_state WHERE singleton = 1",
  );
  const setPause = db.prepare<[number]>("UPDATE trigger_state SET paused = ? WHERE singleton = 1");
  const setTail = db.prepare<[number]>("UPDATE trigger_state SET tail = ? WHERE singleton = 1");

  const current = `SELECT ${currentFields} FROM triggers t ${currentRevision}`;
  const setArchived = db.prepare<[number, string]>("UPDATE triggers SET archived = ?, enabled = 0 WHERE id = ?");
  const byRef = db.prepare<[string, string, string], TriggerRow>(
    `${current} WHERE t.projectId = ? AND (t.name = ? OR t.id = ?)`,
  );
  const byId = db.prepare<[string], TriggerRow>(`${current} WHERE t.id = ?`);
  const byRoute = db.prepare<[string, string, string | null], TriggerRow>(
    `${current} WHERE t.route = ? AND t.projectId = ? AND r.webhookId IS ? AND t.archived = 0 ORDER BY t.name`,
  );
  const ofTypes = db.prepare<[string, string], TriggerRow>(
    `${current} WHERE t.projectId = ? AND t.type IN (SELECT value FROM json_each(?)) ORDER BY t.name`,
  );
  const bound = db.prepare<[string], TriggerRow>(`${current} WHERE r.webhookId = ? ORDER BY t.projectId, t.name`);
  const disableRow = db.prepare<[string]>("UPDATE triggers SET enabled = 0 WHERE id = ?");
  const enabledSchedules = db.prepare<[], TriggerRow>(`${current} WHERE t.type = 'cron.tick' AND t.enabled = 1`);
  const scopeHasTriggers = db.prepare<[string]>(
    "SELECT 1 FROM json_each(?) p JOIN triggers t ON t.projectId = p.value LIMIT 1",
  );
  const summaryRows = db.prepare<
    {
      projects: string;
      groupIndex: number;
      after: string;
      search: string;
      status: number | null;
      type: string | null;
      archived: number;
      limit: number;
      historyBefore: number;
    },
    SummaryRow
  >(`
    WITH page AS MATERIALIZED (
      SELECT ${currentFields}, p.key AS groupIndex
      FROM json_each(@projects) p JOIN triggers t ON t.projectId = p.value
      ${currentRevision}
      WHERE (p.key, t.name) > (@groupIndex, @after)
      AND t.archived = @archived
      AND (@type IS NULL OR t.type = @type)
      AND (instr(t.name, @search) > 0 OR instr(lower(t.displayName), @search) > 0) AND (@status IS NULL OR t.enabled = @status)
      ORDER BY p.key, t.name LIMIT @limit
    ), last_firing AS (
      SELECT d.triggerId, max(d.firingSeq) AS seq FROM page
      JOIN trigger_decisions d ON d.triggerId = page.id AND d.firingSeq IS NOT NULL
      GROUP BY d.triggerId
    )
    SELECT page.*, json_extract(e.payload, '$.occurredAt') AS lastFiredAt FROM page
    LEFT JOIN last_firing f ON f.triggerId = page.id
    LEFT JOIN trigger_decisions d ON d.firingSeq = f.seq
    LEFT JOIN trigger_events e ON e.seq = d.eventSeq AND e.receivedAt > @historyBefore
    ORDER BY page.groupIndex, page.name
  `);
  const insertTrigger = db.prepare<
    [string, string, string, string | null, string, string, string | null, number | null]
  >(`
    INSERT INTO triggers (id, projectId, name, displayName, type, route, revision, enabled, templateId, templateVersion)
    VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
  `);
  const insertRevision = db.prepare<[string, number, string, string | null]>(
    "INSERT INTO trigger_revisions (triggerId, revision, config, webhookId) VALUES (?, ?, ?, ?)",
  );
  const updateTrigger = db.prepare<[number, number, string, string]>(
    "UPDATE triggers SET revision = ?, enabled = ?, route = ? WHERE id = ?",
  );
  const readOrigin = db.prepare<[string], { id: string | null; version: number | null }>(
    "SELECT templateId AS id, templateVersion AS version FROM triggers WHERE id = ?",
  );
  const deleteTrigger = db.prepare<[string]>("DELETE FROM triggers WHERE id = ?");
  const deleteRevisions = db.prepare<[string]>("DELETE FROM trigger_revisions WHERE triggerId = ?");
  const deleteTriggerDecisions = db.prepare<[string]>("DELETE FROM trigger_decisions WHERE triggerId = ?");
  const hasFirings = db.prepare<[string]>(
    "SELECT 1 FROM trigger_decisions WHERE triggerId = ? AND firingSeq IS NOT NULL LIMIT 1",
  );

  const findEvent = db.prepare<[string, string], { seq: number }>(
    "SELECT seq FROM trigger_events WHERE projectId = ? AND eventId = ?",
  );
  const retainedEvent = db.prepare<[string, string, number, string | null], EventRow>(`
    SELECT seq, payload, duplicateCount FROM trigger_events
    WHERE projectId = ? AND eventId = ? AND receivedAt > ? AND webhookId IS ? AND payload IS NOT NULL
  `);
  const retainedEvents = db.prepare<[string, string, number, number, string | null, number], EventRow>(`
    SELECT seq, payload, duplicateCount FROM trigger_events
    WHERE projectId = ? AND type = ? AND seq < ? AND receivedAt > ? AND webhookId IS ? AND payload IS NOT NULL
    ORDER BY seq DESC LIMIT ?
  `);
  const insertEvent = db.prepare<[string, string, string, string, number, string, string | null], { seq: number }>(`
    INSERT INTO trigger_events (projectId, eventId, type, subject, receivedAt, payload, webhookId)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING seq
  `);
  const recordDuplicate = db.prepare<[number]>(
    "UPDATE trigger_events SET duplicateCount = duplicateCount + 1 WHERE seq = ?",
  );
  const insertDecision = db.prepare<[number, string, number, MatchReason, number | null]>(
    "INSERT INTO trigger_decisions (eventSeq, triggerId, revision, reason, firingSeq) VALUES (?, ?, ?, ?, ?)",
  );

  const activity = `
    SELECT d.seq, d.revision, d.reason, d.firingSeq, r.config, e.eventId, e.subject, e.payload, e.duplicateCount, e.receivedAt
    FROM trigger_decisions d
    JOIN trigger_revisions r ON r.triggerId = d.triggerId AND r.revision = d.revision
    JOIN trigger_events e ON e.seq = d.eventSeq
    WHERE d.triggerId = ?
  `;
  const decisionRows = db.prepare<[string, number, number], ActivityRow>(
    `${activity} AND d.seq < ? ORDER BY d.seq DESC LIMIT ?`,
  );
  const firingRows = db.prepare<[string, number, number], ActivityRow>(
    `${activity} AND d.firingSeq IS NOT NULL AND d.firingSeq < ? ORDER BY d.firingSeq DESC LIMIT ?`,
  );
  const evidenceRow = db.prepare<[string, string, string, number], ActivityRow>(
    `${activity} AND e.projectId = ? AND e.eventId = ? AND e.receivedAt > ?`,
  );
  const feedRows = db.prepare<[string, number, number, number], FiringRow>(`
    SELECT d.firingSeq, d.revision, e.payload, e.eventId, e.receivedAt FROM trigger_decisions d JOIN trigger_events e ON e.seq = d.eventSeq
    WHERE d.triggerId = ? AND d.revision = ? AND d.firingSeq > ? ORDER BY d.firingSeq LIMIT ?
  `);

  // Retention walks only the partial index of rows that still hold a payload. Deduplication
  // checkpoints stay for 90 days and far outnumber them, so no retention query may scan them.
  const live = "trigger_events INDEXED BY trigger_events_live WHERE payload IS NOT NULL";
  const eventCutoff = db.prepare<[number], { seq: number }>(
    `SELECT seq FROM ${live} ORDER BY seq DESC LIMIT 1 OFFSET ?`,
  );
  const decisionCutoff = db.prepare<[number], { seq: number }>(
    "SELECT seq FROM trigger_decisions ORDER BY seq DESC LIMIT 1 OFFSET ?",
  );
  const hasAgedEvents = db.prepare<[number], { seq: number }>(`SELECT seq FROM ${live} AND receivedAt <= ? LIMIT 1`);
  const expiredSeqs = `SELECT seq FROM ${live} AND (seq <= @eventsThrough OR receivedAt <= @historyBefore)`;
  const expiredEvents = `seq IN (${expiredSeqs})`;
  const expiredDecisions = `d.seq <= @decisionsThrough OR d.eventSeq IN (${expiredSeqs})`;
  const recordGaps = db.prepare<Retention>(`
    UPDATE trigger_revisions AS r SET prunedThrough = max(r.prunedThrough, gone.lastFiring)
    FROM (
      SELECT d.triggerId, d.revision, max(d.firingSeq) AS lastFiring FROM trigger_decisions d
      WHERE (${expiredDecisions}) AND d.firingSeq IS NOT NULL GROUP BY d.triggerId, d.revision
    ) AS gone WHERE r.triggerId = gone.triggerId AND r.revision = gone.revision
  `);
  // Mark reader gaps at the normal boundary. Pending writes privately retain their
  // parent decision and evidence until a subsequent prune sees a terminal receipt.
  const deleteDecisions = db.prepare<Retention>(`
    DELETE FROM trigger_decisions AS d WHERE (${expiredDecisions}) AND NOT EXISTS (
      SELECT 1 FROM trigger_receipts r WHERE r.seq = d.firingSeq
        AND (r.queued = 1 OR json_extract(r.receipt, '$.state') = 'pending'
          OR json_extract(r.receipt, '$.dispatch') = 'pending')
    )`);
  const clearPayloads = db.prepare<Pick<Retention, "eventsThrough" | "historyBefore">>(
    `UPDATE trigger_events SET payload = NULL WHERE ${expiredEvents}
       AND NOT EXISTS (SELECT 1 FROM trigger_decisions d WHERE d.eventSeq = trigger_events.seq)`,
  );
  const deleteCheckpoints = db.prepare<[number]>(
    "DELETE FROM trigger_events WHERE receivedAt <= ? AND payload IS NULL",
  );

  const feedQueries = (() => {
    const joins = `
      FROM trigger_decisions d
      JOIN triggers t ON t.id = d.triggerId
      JOIN trigger_events e ON e.seq = d.eventSeq AND e.projectId = t.projectId
      LEFT JOIN trigger_receipts c ON c.seq = d.firingSeq
      LEFT JOIN trigger_plans p ON p.triggerId = t.id AND p.revision = d.revision`;
    const inProjects = "t.projectId IN (SELECT value FROM json_each(@projects)) AND e.receivedAt > @cutoff";
    const awaitingReview = `d.firingSeq IS NOT NULL AND d.revision = t.revision AND t.enabled = 1
      AND e.payload IS NOT NULL AND c.seq IS NULL AND json_extract(p.plan, '$.mode') = 'review'`;
    const inSource = "(@type IS NULL OR t.type = @type)";
    const task = "json_extract(c.receipt, '$.state')";
    const dispatch = "json_extract(c.receipt, '$.dispatch')";
    const uncertain = `'uncertain' IN (${task}, ${dispatch})`;
    // Use the historical plan. An unassigned task only needs attention if an agent was expected.
    const attention = `(${task} = 'blocked' OR ${uncertain} OR
      (${task} = 'created' AND ${dispatch} IS NULL AND json_type(p.plan, '$.agent') IS NOT NULL))`;
    return {
      // Keep background badge reads cheap. Only an open feed needs the two source-scoped counts.
      badge: db.prepare<Pick<FeedScope, "projects" | "cutoff">, { pending: number }>(
        `SELECT count(*) AS pending ${joins} WHERE ${inProjects} AND ${awaitingReview}`,
      ),
      count: db.prepare<FeedScope, FeedCounts>(
        `SELECT count(*) FILTER (WHERE ${awaitingReview}) AS projectPending,
                count(*) FILTER (WHERE ${inSource} AND ${awaitingReview}) AS pending,
                count(*) FILTER (WHERE ${inSource} AND ${attention}) AS attention
          ${joins} WHERE ${inProjects} AND d.firingSeq IS NOT NULL`,
      ),
      rows: db.prepare<FeedScope & { outcome: string; before: number; size: number }, FeedRow>(`
        SELECT ${currentFields}, d.seq, d.revision AS historicalRevision, d.reason, d.firingSeq,
          e.receivedAt, e.payload, e.eventId, e.subject, c.receipt,
          ${planFields},
          CASE WHEN t.revision = d.revision THEN p.plan END AS plan
        ${joins}
        ${currentRevision}
        WHERE ${inProjects} AND ${inSource} AND d.seq < @before AND CASE @outcome
          WHEN 'all' THEN 1
          WHEN 'review' THEN ${awaitingReview}
          WHEN 'fired' THEN d.firingSeq IS NOT NULL
          WHEN 'skipped' THEN d.firingSeq IS NULL
          WHEN 'blocked' THEN ${attention}
          WHEN 'uncertain' THEN ${uncertain}
          WHEN 'pending' THEN 'pending' IN (${task}, ${dispatch})
          WHEN 'started' THEN ${dispatch} = 'started'
          WHEN 'recorded' THEN d.firingSeq IS NOT NULL AND p.plan IS NULL
          ELSE ${task} = @outcome END
        ORDER BY d.seq DESC LIMIT @size`),
    };
  })();
  function feedScope(projects: string[], type?: string): FeedScope {
    return { projects: JSON.stringify(projects), type: type ?? null, cutoff: Date.now() - historyLifetime };
  }

  function prune(now: number): void {
    const historyBefore = now - historyLifetime;
    const eventsThrough = eventCutoff.get(retention.eventPayloads)?.seq ?? 0;
    const decisionsThrough = decisionCutoff.get(retention.decisions)?.seq ?? 0;
    if (eventsThrough || decisionsThrough || hasAgedEvents.get(historyBefore)) {
      const cutoff = { eventsThrough, decisionsThrough, historyBefore };
      recordGaps.run(cutoff);
      deleteDecisions.run(cutoff);
      clearPayloads.run(cutoff);
    }
    deleteCheckpoints.run(now - dedupeLifetime);
  }

  function state() {
    const value = readState.get();
    if (!value) throw new Error("ledger_state_missing");
    return value;
  }

  function get(project: string, ref: string): Trigger {
    const row = byRef.get(project, ref, ref);
    if (!row) throw new TriggerError("trigger_not_found");
    return toTrigger(row);
  }

  function atRevision(project: string, ref: string, revision: number): Trigger {
    const trigger = get(project, ref);
    if (trigger.revision !== revision) throw new TriggerError("revision_conflict");
    return trigger;
  }

  const create = db.transaction<Ledger["create"]>(
    (project, name, requested, { idempotent, template, displayName, webhookId }) => {
      if (!triggerName.safeParse(name).success) throw new TriggerError("invalid_name");
      const id = triggerId();
      const trigger = triggerSchema.parse({
        id,
        projectId: project,
        name,
        ...(webhookId && { webhookId }),
        ...(displayName && { displayName }),
        revision: 1,
        enabled: false,
        ...requested,
      });
      const existing = byRef.get(project, name, name);
      if (existing) {
        const same =
          existing.webhookId === (webhookId ?? null) &&
          existing.type === trigger.type &&
          existing.config === JSON.stringify(trigger.config);
        if (idempotent && same) return { trigger: toTrigger(existing), existed: true };
        throw new TriggerError("trigger_name_conflict", {
          diff: { current: definitionOf(existing.type, existing.config), requested },
        });
      }
      insertTrigger.run(
        id,
        project,
        name,
        trigger.displayName ?? null,
        trigger.type,
        route(trigger.type, trigger.config, id),
        template?.id ?? null,
        template?.version ?? null,
      );
      insertRevision.run(id, 1, JSON.stringify(trigger.config), webhookId ?? null);
      return { trigger, existed: false };
    },
  );

  const edit = db.transaction<Ledger["edit"]>((project, ref, revision, requested, webhookId) => {
    const current = atRevision(project, ref, revision);
    if (current.archived) throw new TriggerError("trigger_archived");
    if (requested.type !== current.type) throw new TriggerError("invalid_config");
    const next = triggerSchema.parse({
      ...current,
      ...requested,
      ...(webhookId && { webhookId }),
      revision: revision + 1,
      enabled: false,
    });
    insertRevision.run(next.id, next.revision, JSON.stringify(next.config), next.webhookId ?? null);
    updateTrigger.run(next.revision, 0, route(next.type, next.config, next.id), next.id);
    return next;
  });

  const enable = db.transaction<Ledger["enable"]>((project, ref, revision, enabled) => {
    const trigger = atRevision(project, ref, revision);
    if (trigger.archived) throw new TriggerError("trigger_archived");
    updateTrigger.run(revision, Number(enabled), route(trigger.type, trigger.config, trigger.id), trigger.id);
    return { ...trigger, enabled };
  });

  const archive = db.transaction<Ledger["archive"]>((project, ref, revision, archived) => {
    const trigger = atRevision(project, ref, revision);
    if (Boolean(trigger.archived) === archived) throw new TriggerError("revision_conflict");
    setArchived.run(Number(archived), trigger.id);
    return get(project, ref);
  });

  const canDiscard = db.transaction((trigger: Trigger) => {
    if (trigger.enabled || trigger.archived) return false;
    prune(Date.now());
    return !hasFirings.get(trigger.id);
  });

  const discard = db.transaction<Ledger["discard"]>((project, ref, revision) => {
    const trigger = atRevision(project, ref, revision);
    if (!canDiscard(trigger)) throw new TriggerError("trigger_in_use");
    deleteTriggerDecisions.run(trigger.id);
    deleteRevisions.run(trigger.id);
    deleteTrigger.run(trigger.id);
  });

  /** Decisions and checkpoint share the same webhook origin. */
  function capture(
    projectId: string,
    routeKey: string,
    { key, ...occurrence }: Occurrence,
    now: number,
    webhookId: string | null,
    targets: Trigger[],
  ) {
    const event = eventSchema.parse({
      ...occurrence,
      id: eventId(occurrence.type, projectId, webhookId ? JSON.stringify([webhookId, routeKey, key]) : key),
      projectId,
      schemaVersion: 1,
    });
    const existing = findEvent.get(projectId, event.id);
    if (existing) {
      recordDuplicate.run(existing.seq);
      return { matches: 0, duplicate: true };
    }
    const stored = insertEvent.get(
      projectId,
      event.id,
      event.type,
      event.subject,
      now,
      JSON.stringify(event),
      webhookId,
    );
    if (!stored) throw new Error("event_insert_failed");
    const { paused, tail } = state();
    let seq = tail;
    for (const trigger of targets) {
      const decision = evaluate(trigger, paused === 1, event);
      insertDecision.run(stored.seq, trigger.id, trigger.revision, decision.reason, decision.wouldFire ? ++seq : null);
    }
    if (seq !== tail) setTail.run(seq);
    return { matches: seq - tail, duplicate: false };
  }

  const ingest = db.transaction((occurrence: Occurrence, destination: Parameters<Ledger["ingest"]>[1]) => {
    if (external(occurrence.type) !== (typeof destination !== "string")) throw new TriggerError("invalid_config");
    const routeKey = route(occurrence.type, occurrence.data, occurrence.subject);
    const { projects, webhookId } =
      typeof destination === "string" ? { projects: [destination], webhookId: null } : destination;
    const now = Date.now();
    let matches = 0,
      observed = false,
      duplicate = true;
    for (const project of projects) {
      const targets = byRoute.all(routeKey, project, webhookId).map(toTrigger);
      if (!targets.length) continue;
      if (!observed) prune(now);
      const result = capture(project, routeKey, occurrence, now, webhookId, targets);
      observed = true;
      matches += result.matches;
      duplicate &&= result.duplicate;
    }
    return { observed, matches, duplicate: observed && duplicate };
  });

  const test = db.transaction<Ledger["test"]>((project, ref, id, unmapped) => {
    const trigger = get(project, ref);
    const row =
      id === undefined
        ? undefined
        : retainedEvent.get(project, id, Date.now() - historyLifetime, trigger.webhookId ?? null);
    if (id !== undefined && !row) throw new TriggerError("event_not_found");
    const event = row && parseEvent(row.payload);
    return { ...evaluate(trigger, state().paused === 1, event, unmapped), event };
  });

  const readPage = db.transaction((triggerId: string, revision: number, after: number, limit: number) => {
    const { tail } = state();
    if (!Number.isSafeInteger(after) || after < 0 || after > tail) throw new TriggerError("invalid_cursor");
    prune(Date.now());
    const row = byId.get(triggerId);
    if (!row) throw new TriggerError("trigger_not_found");
    if (row.revision !== revision) throw new TriggerError("revision_conflict");
    if (after < row.prunedThrough) return new RetentionGap(row.prunedThrough, tail);

    const size = pageLimit(limit);
    const rows = feedRows.all(triggerId, revision, after, size + 1);
    const hasMore = rows.length > size;
    const items = rows.slice(0, size).map((firing) => ({
      id: firingId(triggerId, firing),
      triggerId,
      revision: firing.revision,
      event: parseEvent(firing.payload),
    }));
    return { items, next: rows[items.length - 1]?.firingSeq ?? after, hasMore };
  });

  function timeline(project: string, ref: string, view: "decisions" | "firings", limit: number, cursor?: string) {
    return db
      .transaction(() => {
        const trigger = get(project, ref);
        prune(Date.now());
        const rows = view === "decisions" ? decisionRows : firingRows;
        const page = descending(
          JSON.stringify(["activity", view, trigger.id]),
          cursor,
          limit,
          (before, size) => rows.all(trigger.id, before, size),
          (row) => (view === "decisions" ? row.seq : (row.firingSeq ?? 0)),
        );
        return { items: page.items.map((row) => toActivityItem(trigger.id, row)), nextCursor: page.nextCursor };
      })
      .immediate();
  }

  // Side effects reload timers, wake the task consumer and notify panels. Inside a transaction, defer
  // them until the outermost `atomic` commits, so a rollback never exposes uncommitted state.
  let pending: boolean | undefined;
  function notify(schedules: boolean) {
    pending = Boolean(pending) || schedules;
    if (!db.inTransaction) flush();
  }
  function flush() {
    const schedules = pending;
    pending = undefined;
    if (schedules !== undefined) changed?.(schedules);
  }
  function atomic<T>(work: () => T): T {
    const outermost = !db.inTransaction;
    try {
      const result = db.transaction(work).immediate();
      if (outermost) flush();
      return result;
    } catch (error) {
      if (outermost) pending = undefined;
      throw error;
    }
  }

  return {
    atomic,
    paused: () => state().paused === 1,
    pause: (value) => {
      setPause.run(Number(value));
      notify(false);
    },
    create: (...args) => create.immediate(...args),
    edit: (...args) => {
      const result = edit.immediate(...args);
      notify(result.type === "cron.tick");
      return result;
    },
    archive: (...args) => {
      const result = archive.immediate(...args);
      notify(result.type === "cron.tick");
      return result;
    },
    enable: (...args) => {
      const result = enable.immediate(...args);
      notify(result.type === "cron.tick");
      return result;
    },
    get,
    ofTypes: (project, types) => ofTypes.all(project, JSON.stringify(types)).map(toTrigger),
    bindings: (webhookId) => bound.all(webhookId).map(toTrigger),
    disableBound: (webhookId, allowed) =>
      atomic(() => {
        const refused = bound
          .all(webhookId)
          .map(toTrigger)
          .filter((trigger) => !allowed(trigger));
        for (const { id, enabled } of refused) if (enabled) disableRow.run(id);
        if (refused.some(({ enabled }) => enabled)) notify(false);
        return refused.map(({ id }) => id);
      }),
    atRevision,
    templateOrigin(triggerId) {
      const row = readOrigin.get(triggerId);
      return row?.id ? templatePin.parse(row) : null;
    },
    summaries(projectIds, search, status, limit, cursor, type) {
      // The host supplies the ordered project set. Reject stale pages after a reorder or removal.
      const projects = JSON.stringify(projectIds);
      const scope = createHash("sha256")
        .update(JSON.stringify(["summaries", projectIds, search, status, type]))
        .digest("hex");
      const position = cursor === undefined ? "0:" : decodeCursor(scope, cursor);
      const [index, after] = position.split(":");
      const groupIndex = Number(index);
      if (
        after === undefined ||
        !Number.isSafeInteger(groupIndex) ||
        groupIndex < 0 ||
        (cursor !== undefined && (groupIndex >= projectIds.length || !triggerName.safeParse(after).success)) ||
        position !== `${groupIndex}:${after}`
      )
        throw new TriggerError("invalid_cursor");
      const size = pageLimit(limit);
      const rows = summaryRows.all({
        projects,
        groupIndex,
        after,
        search,
        type: type ?? null,
        archived: Number(status === "archived"),
        status: status === "all" || status === "archived" ? null : Number(status === "enabled"),
        limit: size + 1,
        historyBefore: Date.now() - historyLifetime,
      });
      const items = rows
        .slice(0, size)
        .map(({ groupIndex: _index, lastFiredAt, ...row }) => ({ ...toTrigger(row), lastFiredAt }));
      const last = rows[size - 1];
      return {
        items,
        projectEmpty: !items.length && !scopeHasTriggers.get(projects),
        nextCursor: last && rows.length > size ? encodeCursor(scope, `${last.groupIndex}:${last.name}`) : null,
      };
    },
    awaitingReview: (projects) => feedQueries.badge.get(feedScope(projects))?.pending ?? 0,
    feed(projects, { projectId, type, outcome, limit, cursor }) {
      const scope = feedScope(projects, type);
      const key = createHash("sha256")
        .update(JSON.stringify(["feed", projects, projectId, type, outcome]))
        .digest("hex");
      const { count, rows } = feedQueries;
      const batch = descending(
        key,
        cursor,
        limit,
        (before, size) => rows.all({ ...scope, outcome, before, size }),
        (row) => row.seq,
      );
      return {
        ...(count.get(scope) ?? { pending: 0, projectPending: 0, attention: 0 }),
        nextCursor: batch.nextCursor,
        items: batch.items.map((row) => ({
          trigger: toTrigger(row),
          item: {
            ...toActivityItem(row.id, { ...row, revision: row.historicalRevision }),
            ...planSummary(row),
            ...(row.receipt && { receipt: taskReceipt.parse(JSON.parse(row.receipt)) }),
          },
          plan: row.plan ? taskPlan.parse(JSON.parse(row.plan)) : null,
          recordedAt: new Date(row.receivedAt).toISOString(),
        })),
      };
    },
    canDiscard: (trigger) => canDiscard.immediate(trigger),
    discard: (...args) => discard.immediate(...args),
    activity: timeline,
    inspect(project, ref, id) {
      const trigger = get(project, ref);
      const row = evidenceRow.get(trigger.id, project, id, Date.now() - historyLifetime);
      if (!row) throw new TriggerError("event_not_found");
      const event = row.payload === null ? null : parseEvent(row.payload);
      return {
        eventId: id,
        revision: row.revision,
        reason: row.reason,
        event,
        duplicateCount: row.duplicateCount,
        compared: event && compare(definitionOf(trigger.type, row.config), event.data),
        firingId: row.firingSeq === null ? null : firingId(trigger.id, row),
      };
    },
    events(project, ref, limit, cursor) {
      const trigger = get(project, ref);
      const historyBefore = Date.now() - historyLifetime;
      const page = descending(
        JSON.stringify(["events", trigger.id]),
        cursor,
        limit,
        (before, size) =>
          retainedEvents.all(project, trigger.type, before, historyBefore, trigger.webhookId ?? null, size),
        (row) => row.seq,
      );
      return {
        items: page.items.map(({ payload }) => {
          const { id, subject, occurredAt, data } = parseEvent(payload);
          return { id, subject, occurredAt, data };
        }),
        nextCursor: page.nextCursor,
      };
    },
    ingest: (occurrence, destination) => {
      const result = ingest.immediate(occurrence, destination);
      if (result.observed) notify(false);
      return { matches: result.matches, duplicate: result.duplicate };
    },
    schedules: () =>
      enabledSchedules
        .all()
        .map(toTrigger)
        .flatMap((trigger) =>
          trigger.type === "cron.tick"
            ? [{ triggerId: trigger.id, projectId: trigger.projectId, ...trigger.config }]
            : [],
        ),
    test: (...args) => test.deferred(...args),
    tail: () => state().tail,
    page(triggerId, revision, after, limit) {
      const result = readPage.immediate(triggerId, revision, after, limit);
      if (result instanceof RetentionGap) throw result;
      return result;
    },
    tasks: createTaskRecords(db),
    traces: createTraceRecords(db),
  };
}
