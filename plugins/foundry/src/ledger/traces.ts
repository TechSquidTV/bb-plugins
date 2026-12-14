import type Database from "better-sqlite3";
import { firingId } from "../core/ids";
import type { FiringFacts } from "../core/otel";
import type { TraceRecords } from "../ports";

/** Firing facts for spans and the span context saved for each reported firing. */
export function createTraceRecords(db: Database.Database): TraceRecords {
  const facts = db.prepare<
    [number, number],
    Omit<FiringFacts, "firingId"> & { firingSeq: number }
  >(`SELECT d.firingSeq, d.triggerId, d.revision, t.name AS triggerName, t.projectId,
      e.eventId, e.type AS eventType, e.subject, e.receivedAt
    FROM trigger_decisions d JOIN trigger_events e ON e.seq = d.eventSeq JOIN triggers t ON t.id = d.triggerId
    WHERE d.firingSeq > ? ORDER BY d.firingSeq LIMIT ?`);
  const last = db.prepare<[], { last: number | null }>("SELECT max(firingSeq) AS last FROM trigger_decisions");
  const save = db.prepare<[number, string, string, number]>(
    "INSERT INTO trigger_trace_context VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
  );
  const load = db.prepare<[number], { traceId: string; spanId: string; traceFlags: number }>(
    "SELECT traceId, spanId, traceFlags FROM trigger_trace_context WHERE firingSeq = ?",
  );
  return {
    lastFiring: () => last.get()?.last ?? 0,
    firingsAfter: (after, limit) =>
      facts.all(after, limit).map((row) => ({ ...row, firingId: firingId(row.triggerId, row) })),
    saveContext: (seq, { traceId, spanId, traceFlags }) => void save.run(seq, traceId, spanId, traceFlags),
    context: (seq) => load.get(seq),
  };
}
