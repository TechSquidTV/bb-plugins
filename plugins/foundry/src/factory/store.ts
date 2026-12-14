import { historyLifetime, dedupeLifetime } from "../core/retention";
import { eventSchema } from "../core/sources";
import type Database from "better-sqlite3";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { TriggerError } from "../core/errors";
import type { Ledger } from "../ports";
import {
  worker,
  libraryWorker,
  portable,
  type LibraryWorker,
  binding,
  receipt,
  factoryLimits,
  type Files,
  type Worker,
  type Binding,
  type Receipt,
  type Directory,
} from "./contract";
import { exportFactory, markdown } from "./ofs";

export function unavailable(): never {
  throw new TriggerError("unavailable_worker");
}
export function createStore(db: Database.Database, ledger: Ledger, notify: () => void) {
  // A dispatch interrupted by a reload has no known outcome.
  db.exec(`
 UPDATE worker_runs SET body=json_set(body,'$.state','unknown') WHERE json_extract(body,'$.state')='dispatching';
 UPDATE worker_runs SET body=json_set(body,'$.state','accepted') WHERE thread IS NOT NULL AND json_extract(body,'$.state')='unknown';
 `);
  type Row = { body: string };
  const library = db.prepare<[], Row>(
    "SELECT body FROM worker_library w WHERE revision=(SELECT max(revision) FROM worker_library WHERE name=w.name) ORDER BY name",
  );
  const readLibrary = (row: Row) => libraryWorker.parse(JSON.parse(row.body));
  const libraryRevision = db.prepare<[string, number], Row>(
    "SELECT body FROM worker_library WHERE name=? AND revision=?",
  );
  const pins = db.prepare<[string], Directory["pins"][number]>(
    "SELECT name,revision FROM worker_pins WHERE project=? ORDER BY name",
  );
  const all = db.prepare<[string], Row & { token: string }>(
    "SELECT token,body FROM current_workers WHERE project=? ORDER BY name",
  );
  const current = db.prepare<[string, string], Row>("SELECT body FROM current_workers WHERE project=? AND name=?");
  const links = db.prepare<[string], Row>(
    `SELECT l.body FROM worker_links l JOIN triggers t ON t.id=l.triggerId AND t.revision=l.triggerRevision AND t.projectId=l.project WHERE project=? AND t.archived=0`,
  );
  const pendingFrom = `FROM worker_links l
 JOIN triggers t ON t.id=l.triggerId AND t.revision=l.triggerRevision AND t.projectId=l.project
 JOIN trigger_decisions d ON d.triggerId=t.id AND d.revision=t.revision AND d.firingSeq>l.startSeq
 JOIN trigger_events e ON e.seq=d.eventSeq AND e.projectId=l.project
 JOIN current_workers w ON w.project=l.project AND w.name=json_extract(l.body,'$.name') AND w.revision=json_extract(l.body,'$.revision')
 WHERE e.receivedAt>=? AND t.enabled=1 AND t.archived=0 AND e.payload IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM worker_runs r WHERE r.effect=t.id||':'||e.eventId)`;
  const count = db.prepare<[number, string], { total: number }>(
    `SELECT COUNT(*) AS total ${pendingFrom} AND l.project IN (SELECT value FROM json_each(?))`,
  );
  const byThread = db.prepare<[string, string, number], Row>(
    "SELECT body FROM worker_runs WHERE project=? AND thread=? AND (created>=? OR json_extract(body,'$.state')='accepted')",
  );
  type Job = Row & { eventId: string; payload: string; firingSeq: number };
  const selectJobs = `SELECT l.body,e.eventId,e.payload,d.firingSeq ${pendingFrom} AND l.project=?`;
  const jobs = db.prepare<[number, string, number], Job>(
    selectJobs + " AND d.firingSeq<? ORDER BY d.firingSeq DESC LIMIT 101",
  );
  const job = db.prepare<[number, string, string, string], Job>(selectJobs + " AND t.id=? AND e.eventId=?");
  const outstanding = new Set(
    db
      .prepare<[], { thread: string }>(
        "SELECT thread FROM worker_runs WHERE thread IS NOT NULL AND json_extract(body,'$.state')='accepted'",
      )
      .all()
      .map((row) => row.thread),
  );
  // BB can report that a thread failed or was cancelled before the dispatch that started it has saved
  // the thread ID. Keep those outcomes while any dispatch is in flight, so the run does not stay accepted.
  // A new thread starts idle, so an idle report settles nothing here.
  const dispatching = new Set<string>();
  const early = new Map<string, "failed" | "cancelled">();
  const cleanup = db.prepare(
    "DELETE FROM worker_runs WHERE created<? AND json_extract(body,'$.state') NOT IN ('accepted','dispatching')",
  );
  cleanup.run(Date.now() - dedupeLifetime);
  const runs = db.prepare<[string, number], Row>(
    "SELECT body FROM worker_runs WHERE project=? AND (created>=? OR json_extract(body,'$.state') IN ('dispatching','accepted')) ORDER BY created DESC LIMIT 100",
  );
  // The 100 most recent project runs can all belong to one busy worker.
  const latest = db.prepare<[string, number], Directory["latest"][number]>(`
    SELECT json_extract(body,'$.name') AS name, created AS started, json_extract(body,'$.state') AS state
    FROM worker_runs WHERE rowid IN (
      SELECT (SELECT r.rowid FROM worker_runs r WHERE r.project=w.project AND json_extract(r.body,'$.name')=w.name AND json_extract(r.body,'$.library') IS NULL
        ORDER BY r.created DESC LIMIT 1)
      FROM current_workers w WHERE w.project=?
    ) AND (created>=? OR json_extract(body,'$.state') IN ('dispatching','accepted'))`);
  const activeProjects = db.prepare<[string], { project: string }>(
    "SELECT DISTINCT project FROM workers WHERE project IN (SELECT value FROM json_each(?))",
  );
  const recent = db.prepare<[string, number], Directory["latest"][number] & { projectId: string }>(`
    SELECT project AS projectId,json_extract(body,'$.name') AS name,max(created) AS started,json_extract(body,'$.state') AS state
    FROM worker_runs WHERE project IN (SELECT value FROM json_each(?)) AND json_extract(body,'$.library')=1
    AND (created>=? OR json_extract(body,'$.state') IN ('dispatching','accepted')) GROUP BY project,json_extract(body,'$.name')`);
  const prior = db.prepare<[string, string], Row>("SELECT body FROM worker_runs WHERE project=? AND id=?");
  function get(project: string, name: string, expected: number) {
    const row = current.get(project, name);
    if (!row) unavailable();
    const w = worker.parse(JSON.parse(row.body));
    if (w.revision !== expected) throw new TriggerError("revision_conflict");
    return w;
  }
  const list = (project: string) => all.all(project).map((row) => worker.parse(JSON.parse(row.body)));
  const insertWorker = db.prepare("INSERT INTO workers VALUES(?,?,?,?,?)");
  // Validate the final factory as a whole so a primary change never commits a partial pair.
  function saveRevisions(project: string, revisions: Worker[], pin?: number) {
    if (!revisions.length) return;
    ledger.atomic(() => {
      const final = new Map(list(project).map((w) => [w.name, w]));
      for (const next of revisions) {
        if ((final.get(next.name)?.revision ?? 0) + 1 !== next.revision) throw new TriggerError("revision_conflict");
        const old = final.get(next.name);
        if (pin !== undefined)
          db.prepare("INSERT OR REPLACE INTO worker_pins VALUES(?,?,?)").run(project, next.name, pin);
        else if (old && !isDeepStrictEqual(portable(old), portable(next)))
          db.prepare("DELETE FROM worker_pins WHERE project=? AND name=?").run(project, next.name);
        final.set(next.name, next);
      }
      if (final.size > factoryLimits.workers || [...final.values()].filter((w) => w.role === "foreman").length !== 1)
        throw new TriggerError("unsupported_factory");
      for (const next of revisions)
        insertWorker.run(project, next.name, next.revision, randomUUID(), JSON.stringify(next));
      notify();
    });
  }
  function validTrigger(b: Binding) {
    const t = ledger.atRevision(b.projectId, b.triggerId, b.triggerRevision);
    if (
      t.archived ||
      t.id !== b.triggerId ||
      !["github.pull_request", "cron.tick"].includes(t.type) ||
      ledger.tasks.plan(t.id, t.revision)
    )
      unavailable();
    return t;
  }
  function candidate(row: Job) {
    const b = binding.parse(JSON.parse(row.body));
    const event = eventSchema.parse(JSON.parse(row.payload));
    return {
      name: b.name,
      revision: b.revision,
      triggerId: b.triggerId,
      eventId: row.eventId,
      brief: b.brief,
      context: JSON.stringify(event.data),
    };
  }
  const bindings = (project: string) => links.all(project).map((row) => binding.parse(JSON.parse(row.body)));
  function summary(project: string, linked: boolean, since: number) {
    return {
      linked,
      workers: list(project),
      pins: pins.all(project),
      bindings: bindings(project),
      latest: latest.all(project, since),
    };
  }
  return {
    overview(ids: string[], linked: (project: string) => boolean) {
      const allowed = JSON.stringify(ids);
      const since = Date.now() - historyLifetime;
      return {
        projects: activeProjects
          .all(allowed)
          .map(({ project }) => ({ projectId: project, ...summary(project, linked(project), since) })),
        recent: recent.all(allowed, since),
      };
    },
    library: () => library.all().map(readLibrary),
    libraryHistory: (name: string) =>
      db
        .prepare<[string], Row>("SELECT body FROM worker_library WHERE name=? ORDER BY revision DESC LIMIT 25")
        .all(name)
        .map(readLibrary),
    libraryRevision(name: string, revision: number) {
      const row = libraryRevision.get(name, revision);
      return row ? readLibrary(row) : unavailable();
    },
    saveLibrary(def: Omit<LibraryWorker, "revision">, expected: number) {
      const next = libraryWorker.parse({ ...def, revision: expected + 1 });
      const result = db
        .prepare(
          "INSERT INTO worker_library SELECT ?,?,? WHERE ?=(SELECT coalesce(max(revision),0) FROM worker_library WHERE name=?)",
        )
        .run(next.name, next.revision, JSON.stringify(next), expected, next.name);
      if (!result.changes) throw new TriggerError("revision_conflict");
      notify();
      return next;
    },
    get,
    list,
    saveRevisions,
    outstanding,
    pending(project: string, trigger: string, event: string) {
      const row = !ledger.paused() && job.get(Date.now() - historyLifetime, project, trigger, event);
      return row ? candidate(row) : undefined;
    },
    approvals(projects: string[]) {
      return ledger.paused() ? 0 : (count.get(Date.now() - historyLifetime, JSON.stringify(projects))?.total ?? 0);
    },
    provenance(project: string, thread: string) {
      const row = byThread.get(project, thread, Date.now() - historyLifetime);
      return row ? receipt.parse(JSON.parse(row.body)) : null;
    },
    mentions: (project: string) =>
      all.all(project).map((row) => ({ id: row.token, worker: worker.parse(JSON.parse(row.body)) })),
    resolve: (token: string) => Boolean(db.prepare("SELECT 1 FROM current_workers WHERE token=?").get(token)),
    directory(project: string, linked: boolean, before = Number.MAX_SAFE_INTEGER): Directory {
      const since = Date.now() - historyLifetime;
      const page = ledger.paused() ? [] : jobs.all(since, project, before);
      return {
        ...summary(project, linked, since),
        pending: page.slice(0, 100).map(candidate),
        ...(page.length > 100 && { nextPending: page[99]?.firingSeq }),

        runs: runs.all(project, since).map((row) => receipt.parse(JSON.parse(row.body))),
      };
    },
    export(project: string) {
      const automations: Files = {};
      for (const b of bindings(project)) {
        const t = validTrigger(b);
        get(project, b.name, b.revision);
        const trigger =
          t.type === "cron.tick" && t.config.timeZone === "UTC"
            ? { provider: "schedule", event: "cron_fired", schedule: { cron: t.config.cron } }
            : t.type === "github.pull_request" && t.config.action === "opened"
              ? {
                  provider: "github",
                  event: "pull_request_opened",
                  filter: {
                    repositoryId: t.config.repositoryId,
                    ...(t.config.authorId && { authorId: t.config.authorId }),
                  },
                }
              : null;
        if (!trigger) throw new TriggerError("unsupported_factory");
        automations["automations/" + t.name + "/automation.md"] = markdown(
          { worker: b.name, enabled: false, triggers: [trigger] },
          b.brief,
          "automation",
        );
      }
      return exportFactory(list(project), automations);
    },
    unbind(b: Binding) {
      if (validTrigger(b).enabled) unavailable();
      ledger.atomic(() => {
        const current = bindings(b.projectId).find((link) => link.triggerId === b.triggerId);
        if (JSON.stringify(current) !== JSON.stringify(binding.parse(b))) throw new TriggerError("revision_conflict");
        db.prepare("DELETE FROM worker_links WHERE project=? AND triggerId=?").run(b.projectId, b.triggerId);
      });
      notify();
      return true as const;
    },
    bind(b: Binding) {
      const t = validTrigger(b);
      if (t.enabled) unavailable();
      get(b.projectId, b.name, b.revision);
      db.prepare("INSERT OR REPLACE INTO worker_links VALUES(?,?,?,(SELECT tail FROM trigger_state),?)").run(
        b.projectId,
        t.id,
        t.revision,
        JSON.stringify(b),
      );
      notify();
      return b;
    },
    history(project: string, name: string) {
      return db
        .prepare<[string, string], Row>(
          "SELECT body FROM workers WHERE project=? AND name=? ORDER BY revision DESC LIMIT 25",
        )
        .all(project, name)
        .map((row) => worker.parse(JSON.parse(row.body)));
    },
    previous(project: string, id: string) {
      const row = prior.get(project, id);
      return row ? receipt.parse(JSON.parse(row.body)) : undefined;
    },
    reserve(run: Receipt) {
      cleanup.run(Date.now() - dedupeLifetime);
      const effect = run.origin.kind === "automation" ? run.origin.triggerId + ":" + run.origin.eventId : null;
      if (
        !db
          .prepare("INSERT OR IGNORE INTO worker_runs VALUES(?,?,?,NULL,?,?)")
          .run(run.projectId, run.requestId, run.started, effect, JSON.stringify(run)).changes
      )
        unavailable();
      dispatching.add(run.projectId + "\0" + run.requestId);
      notify();
    },
    /** Save the outcome of a reserved dispatch, applying a failure BB reported before the thread ID was known. */
    update(run: Receipt): Receipt {
      const settled = run.threadId && run.state === "accepted" ? early.get(run.threadId) : undefined;
      const saved: Receipt = settled ? { ...run, state: settled, finished: Date.now() } : run;
      db.prepare("UPDATE worker_runs SET thread=?,body=? WHERE project=? AND id=?").run(
        saved.threadId,
        JSON.stringify(saved),
        saved.projectId,
        saved.requestId,
      );
      dispatching.delete(run.projectId + "\0" + run.requestId);
      if (!dispatching.size) early.clear();
      notify();
      return saved;
    },
    locate(project: string, thread: string, destination: Receipt["destination"]) {
      if (
        db
          .prepare(
            "UPDATE worker_runs SET body=json_set(body,'$.destination',json(?)) WHERE project=? AND thread=? AND json_extract(body,'$.destination.pending')=1",
          )
          .run(JSON.stringify(destination), project, thread).changes
      ) {
        notify();
        return true;
      }
      return false;
    },
    finish(project: string, thread: string, state: "idle" | "failed" | "cancelled") {
      outstanding.delete(thread);
      if (
        db
          .prepare(
            "UPDATE worker_runs SET body=json_set(body,'$.state',?,'$.finished',?) WHERE project=? AND thread=? AND json_extract(body,'$.state')='accepted'",
          )
          .run(state, Date.now(), project, thread).changes
      )
        notify();
      else if (dispatching.size && state !== "idle") early.set(thread, state);
    },
  };
}
