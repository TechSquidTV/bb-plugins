import { expect, it, onTestFinished, vi } from "vite-plus/test";
import Database from "better-sqlite3";
import { pendingReceipt } from "../src/core/tasks";
import { retention } from "../src/core/retention";
import { createLedger } from "../src/ledger";
import { activate, anyThread, codex, day, openLedger, otherProject, project, stored, thread } from "./ledger-fixture";

const other = { type: "bb.thread.created", config: { providerId: "other" } } as const;

it("scopes definitions and summaries by project and checks revisions", () => {
  const { ledger } = openLedger();
  const alpha = ledger.create(project, "alpha", codex, { idempotent: true }).trigger;
  const beta = ledger.create(project, "beta", anyThread, { idempotent: true }).trigger;
  const foreign = ledger.create(otherProject, "alpha", other, { idempotent: true }).trigger;
  expect(alpha).toMatchObject({
    revision: 1,
    enabled: false,
    type: "bb.thread.created",
    config: { providerId: "codex" },
  });
  expect(ledger.get(project, alpha.id)).toEqual(alpha);
  expect(ledger.get(project, alpha.name)).toEqual(alpha);
  expect(ledger.get(otherProject, alpha.name)).toEqual(foreign);
  expect(() => ledger.get(otherProject, alpha.id)).toThrow("trigger_not_found");
  expect(ledger.create(project, alpha.name, codex, { idempotent: true }).trigger).toEqual(alpha);
  expect(() => ledger.create(project, alpha.name, codex, { idempotent: false }).trigger).toThrow(
    "trigger_name_conflict",
  );
  expect(() => ledger.create(project, alpha.name, anyThread, { idempotent: true }).trigger).toThrow(
    "trigger_name_conflict",
  );
  expect(() => ledger.create(project, "Bad Name", anyThread, { idempotent: true }).trigger).toThrow("invalid_name");

  const first = ledger.summaries([project], "", "all", 1);
  expect(first.items).toMatchObject([{ id: alpha.id, lastFiredAt: null }]);
  if (!first.nextCursor) throw new Error("Expected another trigger page");
  expect(ledger.summaries([project], "", "all", 1, first.nextCursor)).toMatchObject({
    items: [{ id: beta.id }],
    nextCursor: null,
  });
  expect(() => ledger.summaries([otherProject], "", "all", 1, first.nextCursor ?? "")).toThrow("invalid_cursor");

  const enabled = ledger.enable(project, alpha.name, 1, true);
  expect(ledger.create(project, alpha.name, codex, { idempotent: true }).trigger).toEqual(enabled);
  expect(() => ledger.edit(project, alpha.id, 2, other)).toThrow("revision_conflict");
  expect(() =>
    ledger.edit(project, alpha.id, 1, { type: "cron.tick", config: { cron: "* * * * *", timeZone: "UTC" } }),
  ).toThrow("invalid_config");
  const edited = ledger.edit(project, alpha.id, 1, other);
  expect(edited).toEqual({ ...alpha, revision: 2, config: { providerId: "other" }, enabled: false });
  expect(() => ledger.enable(project, alpha.name, 1, true)).toThrow("revision_conflict");
});

it("keeps captured matches and dedupes occurrences across reopen and edit", () => {
  const { db, ledger } = openLedger();
  const first = activate(ledger, "first", codex);
  const second = activate(ledger, "second");
  const foreign = activate(ledger, "first", anyThread, otherProject);
  const occurrence = thread("shared");
  ledger.ingest(occurrence, project);
  const initial = ledger.activity(project, first.id, "firings", 10).items;
  expect(initial).toHaveLength(1);
  expect(ledger.activity(project, second.id, "firings", 10).items).toHaveLength(1);
  expect(ledger.tail()).toBe(2);

  const { ledger: reopened } = openLedger(db.serialize());
  reopened.edit(project, first.id, 1, other);
  reopened.enable(project, first.id, 2, true);
  reopened.ingest(occurrence, project);
  reopened.ingest({ ...occurrence, data: { providerId: "other", scope: "root" } }, project);
  expect(reopened.tail()).toBe(2);
  expect(reopened.activity(project, first.id, "firings", 10).items).toEqual(initial);
  const { eventId } = initial[0] ?? { eventId: "" };
  expect(reopened.inspect(project, first.name, eventId)).toMatchObject({
    revision: 1,
    reason: "matched",
    duplicateCount: 2,
    compared: [
      { field: "scope", expected: null, actual: "root" },
      { field: "providerId", expected: "codex", actual: "codex" },
    ],
  });
  expect(reopened.test(project, first.id, eventId)).toMatchObject({ matched: false, reason: "mismatch" });

  reopened.ingest(occurrence, otherProject);
  expect(reopened.tail()).toBe(3);
  expect(reopened.activity(otherProject, foreign.id, "firings", 10).items).toHaveLength(1);
});

it("rolls back the event and all decisions when capture fails mid-write", () => {
  const { db, ledger } = openLedger();
  const first = activate(ledger, "first");
  const second = activate(ledger, "second");
  const occurrence = thread("retry");
  const { id } = stored(occurrence);
  db.exec(`
    CREATE TEMP TRIGGER abort_second_decision BEFORE INSERT ON trigger_decisions
    WHEN NEW.firingSeq = 2 BEGIN SELECT RAISE(ABORT, 'simulated interruption'); END;
  `);
  expect(() => ledger.ingest(occurrence, project)).toThrow("simulated interruption");
  expect(ledger.tail()).toBe(0);
  expect(ledger.activity(project, first.id, "decisions", 10).items).toEqual([]);
  expect(() => ledger.inspect(project, first.id, id)).toThrow("event_not_found");

  const { ledger: reopened } = openLedger(db.serialize());
  reopened.ingest(occurrence, project);
  expect(reopened.tail()).toBe(2);
  for (const trigger of [first, second]) {
    expect(reopened.inspect(project, trigger.id, id)).toMatchObject({ duplicateCount: 0, event: stored(occurrence) });
  }
});

it("records every decision reason, previews without writes and never matches retroactively", () => {
  const { db, ledger } = openLedger();
  const [disabled, mismatch, paused, match] = ["disabled", "mismatch", "paused", "match"].map((key) =>
    thread(key, key === "mismatch" ? "other" : "codex"),
  );
  if (!disabled || !mismatch || !paused || !match) throw new Error("Expected events");
  const trigger = ledger.create(project, "codex-only", codex, { idempotent: false }).trigger;
  expect(ledger.test(project, trigger.name)).toMatchObject({ matched: true, wouldFire: false, reason: "disabled" });
  ledger.ingest(disabled, project);
  ledger.enable(project, trigger.id, 1, true);
  ledger.ingest(mismatch, project);
  ledger.ingest(match, project);
  ledger.pause(true);
  const { ledger: reopened } = openLedger(db.serialize());
  expect(reopened.paused()).toBe(true);
  reopened.ingest(paused, project);
  reopened.pause(false);
  reopened.ingest(paused, project);
  const later = activate(reopened, "created-later");
  reopened.ingest(disabled, project);

  const id = (occurrence: typeof match) => stored(occurrence).id;
  expect(reopened.inspect(project, trigger.id, id(disabled))).toMatchObject({ reason: "disabled" });
  expect(reopened.inspect(project, trigger.id, id(mismatch))).toMatchObject({ reason: "mismatch" });
  expect(reopened.inspect(project, trigger.id, id(paused))).toMatchObject({ reason: "paused" });
  expect(() => reopened.inspect(project, later.id, id(disabled))).toThrow("event_not_found");
  expect(reopened.test(project, trigger.id, id(paused))).toMatchObject({ reason: "matched", wouldFire: true });
  expect(reopened.activity(project, trigger.id, "firings", 10).items).toMatchObject([{ eventId: id(match) }]);
  expect(reopened.tail()).toBe(1);

  const decisions = reopened.activity(project, trigger.name, "decisions", 2);
  expect(decisions.items).toMatchObject([
    { revision: 1, eventId: id(paused), subject: paused.subject, reason: "paused", firingId: null, data: paused.data },
    {
      revision: 1,
      eventId: id(match),
      reason: "matched",
      firingId: ledger.inspect(project, trigger.id, id(match)).firingId,
    },
  ]);
  if (!decisions.nextCursor) throw new Error("Expected more recorded decisions");
  expect(reopened.activity(project, trigger.id, "decisions", 2, decisions.nextCursor)).toMatchObject({
    items: [
      { eventId: id(mismatch), reason: "mismatch" },
      { eventId: id(disabled), reason: "disabled" },
    ],
    nextCursor: null,
  });

  expect(reopened.page(trigger.id, 1, 0, 10).items).toMatchObject([{ event: stored(match) }]);
});

it("routes events only to triggers whose conditions can see them", () => {
  const { ledger } = openLedger();
  const child = activate(ledger, "child", { type: "bb.thread.created", config: { scope: "child" } });
  const webhookId = crypto.randomUUID();
  const repo = activate(
    ledger,
    "repo",
    { type: "github.issue", config: { repositoryId: "7", action: "opened" } },
    project,
    webhookId,
  );
  const otherRepo = activate(
    ledger,
    "other-repo",
    { type: "github.issue", config: { repositoryId: "8", action: "opened" } },
    project,
    webhookId,
  );
  const foreignRepo = activate(
    ledger,
    "repo",
    { type: "github.issue", config: { repositoryId: "7", action: "opened" } },
    otherProject,
    webhookId,
  );
  ledger.ingest(thread("root"), project);
  ledger.ingest(thread("child", "codex", "child"), project);
  expect(ledger.activity(project, child.id, "decisions", 10).items.map(({ reason }) => reason)).toEqual([
    "matched",
    "mismatch",
  ]);

  // A webhook occurrence fans out to every project with a trigger on its route.
  ledger.ingest(
    {
      type: "github.issue",
      key: "42:opened",
      subject: "42",
      occurredAt: "2026-12-12T06:00:00.000Z",
      data: { repositoryId: "7", action: "opened", authorId: "3", issueNumber: 5 },
    },
    { webhookId, projects: [project, otherProject] },
  );
  expect(ledger.activity(project, repo.id, "firings", 10).items).toHaveLength(1);
  expect(ledger.activity(otherProject, foreignRepo.id, "firings", 10).items).toHaveLength(1);
  expect(ledger.activity(project, otherRepo.id, "decisions", 10).items).toEqual([]);
  expect(ledger.events(project, repo.id, 10).items).toMatchObject([{ subject: "42", data: { issueNumber: 5 } }]);
  expect(ledger.events(project, child.id, 10).items).toHaveLength(2);
});

it("discards only disabled definitions without retained firings and keeps their event checkpoints", () => {
  const { ledger } = openLedger();
  const live = activate(ledger, "live", other);
  const draft = ledger.create(project, "draft", anyThread, { idempotent: false }).trigger;
  const occurrence = thread("discard");
  ledger.ingest(occurrence, project);
  expect(ledger.activity(project, draft.id, "decisions", 10).items).toHaveLength(1);
  expect(() => ledger.discard(project, draft.id, 2)).toThrow("revision_conflict");
  expect(() => ledger.discard(project, live.id, 1)).toThrow("trigger_in_use");
  ledger.discard(project, draft.name, 1);
  expect(() => ledger.get(project, draft.id)).toThrow("trigger_not_found");

  const replacement = activate(ledger, draft.name);
  ledger.ingest(occurrence, project);
  expect(replacement.id).not.toBe(draft.id);
  expect(ledger.activity(project, replacement.id, "decisions", 10).items).toEqual([]);
  ledger.ingest(thread("later"), project);
  ledger.enable(project, replacement.id, 1, false);
  expect(() => ledger.discard(project, replacement.id, 1)).toThrow("trigger_in_use");
});

it("paginates firings by commit order and advances only past matching firings", () => {
  const { ledger } = openLedger();
  const trigger = activate(ledger, "all");
  const foreign = activate(ledger, "all", anyThread, otherProject);
  const newer = { ...thread("newer"), occurredAt: "2030-01-01T00:00:00.000Z" };
  const older = { ...thread("older"), occurredAt: "2020-01-01T00:00:00.000Z" };
  ledger.ingest(newer, project);
  ledger.ingest(thread("other-one"), otherProject);
  ledger.ingest(older, project);
  ledger.ingest(thread("other-two"), otherProject);
  expect(ledger.tail()).toBe(4);
  expect(ledger.page(trigger.id, 1, 0, 1)).toMatchObject({ items: [{ event: stored(newer) }], next: 1, hasMore: true });
  expect(ledger.page(trigger.id, 1, 1, 1)).toMatchObject({
    items: [{ event: stored(older) }],
    next: 3,
    hasMore: false,
  });
  expect(ledger.page(trigger.id, 1, 3, 1)).toEqual({ items: [], next: 3, hasMore: false });

  const history = ledger.activity(project, trigger.id, "firings", 1);
  expect(history.items).toMatchObject([{ eventId: stored(older).id }]);
  if (!history.nextCursor) throw new Error("Expected a previous firing");
  expect(ledger.activity(project, trigger.id, "firings", 1, history.nextCursor)).toMatchObject({
    items: [{ eventId: stored(newer).id }],
    nextCursor: null,
  });
  expect(() => ledger.activity(otherProject, foreign.id, "firings", 1, history.nextCursor ?? "")).toThrow(
    "invalid_cursor",
  );
  ledger.edit(project, trigger.id, 1, codex);
  expect(() => ledger.page(trigger.id, 1, 4, 1)).toThrow("revision_conflict");
});

it("expires only cursors that missed a pruned firing and keeps retry checkpoints longer", () => {
  const { db, ledger } = openLedger();
  let now = Date.parse("2026-12-12T06:00:00Z");
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  onTestFinished(() => clock.mockRestore());
  const trigger = activate(ledger, "all");
  const foreign = activate(ledger, "all", anyThread, otherProject);
  const expired = thread("expired");
  ledger.ingest(expired, project);
  now += day;
  const retained = thread("retained");
  ledger.ingest(retained, otherProject);

  now += 29 * day;
  expect(() => ledger.page(trigger.id, 1, 0, 10)).toThrow("cursor_expired");
  expect(ledger.page(trigger.id, 1, 1, 10)).toEqual({ items: [], next: 1, hasMore: false });
  expect(ledger.page(foreign.id, 1, 0, 10)).toMatchObject({
    items: [{ event: stored(retained, otherProject) }],
    next: 2,
  });
  expect(() => ledger.inspect(project, trigger.id, stored(expired).id)).toThrow("event_not_found");
  expect(() => ledger.test(project, trigger.id, stored(expired).id)).toThrow("event_not_found");
  ledger.ingest(expired, project);
  expect(ledger.tail()).toBe(2);

  now += 60 * day;
  const { ledger: reopened } = openLedger(db.serialize());
  expect(reopened.activity(project, trigger.id, "firings", 10).items).toEqual([]);
  expect(reopened.tail()).toBe(2);
  reopened.ingest(expired, project);
  expect(reopened.page(trigger.id, 1, 2, 10)).toMatchObject({
    items: [{ event: stored(expired) }],
    next: 3,
    hasMore: false,
  });
});

it("retains queued, creating and dispatching tasks under pressure, then prunes completed writes", () => {
  const { db, ledger } = openLedger();
  const trigger = activate(ledger, "automatic");
  ledger.tasks.savePlan(trigger.id, 1, {
    trackerId: "tracker",
    title: "Work",
    instructions: "",
    reference: null,
    status: "todo",
    mode: "automatic",
  });
  const events = [thread("queued"), thread("creating"), thread("dispatching")];
  for (const event of events) ledger.ingest(event, project);
  const created = { ...pendingReceipt, state: "created", task: { id: "one", key: "TASK-1" } } as const;
  ledger.tasks.write(2, pendingReceipt);
  ledger.tasks.write(3, { ...created, dispatch: "pending" });
  const foreign = activate(ledger, "load", anyThread, otherProject);
  db.transaction(() => {
    for (let i = 0; i < Math.max(retention.eventPayloads, retention.decisions); i++)
      ledger.ingest(thread(String(i)), otherProject);
  })();
  ledger.page(foreign.id, 1, 0, 1);
  expect(ledger.tasks.next()).toMatchObject({ seq: 1, triggerId: trigger.id });
  for (const event of events)
    expect(ledger.inspect(project, trigger.id, stored(event).id).event).toEqual(stored(event));
  expect(() => ledger.page(trigger.id, 1, 0, 10)).toThrow("cursor_expired");
  ledger.tasks.write(1, { ...pendingReceipt, state: "blocked" });
  ledger.tasks.write(2, created);
  ledger.tasks.write(3, { ...created, dispatch: "started", threadId: "thr_worker" });
  expect(ledger.tasks.firing(project, stored(thread("dispatching")).id, trigger.id)?.receipt?.dispatch).toBe("started");
  ledger.page(foreign.id, 1, 0, 1);
  for (const event of events) expect(ledger.tasks.firing(project, stored(event).id, trigger.id)).toBeUndefined();
});

it("bounds history by size and keeps the global sequence after pruning", () => {
  const { db, ledger } = openLedger();
  const trigger = activate(ledger, "all");
  db.transaction(() => {
    for (let index = 0; index <= 10_000; index++) ledger.ingest(thread(String(index)), project);
  })();
  expect(ledger.tail()).toBe(10_001);
  expect(() => ledger.page(trigger.id, 1, 0, 10)).toThrow("cursor_expired");
  expect(ledger.page(trigger.id, 1, 1, 1)).toMatchObject({
    items: [{ event: stored(thread("1")) }],
    next: 2,
    hasMore: true,
  });
  ledger.ingest(thread("0"), project);
  expect(ledger.tail()).toBe(10_001);
});

it("rejects extra event metadata before storing a checkpoint", () => {
  const { ledger } = openLedger();
  const trigger = activate(ledger, "all");
  const occurrence = thread("private");
  const data: typeof occurrence.data = Object.assign({ title: "private" }, occurrence.data);
  expect(() => ledger.ingest({ ...occurrence, data }, project)).toThrow();
  ledger.ingest(occurrence, project);
  expect(ledger.activity(project, trigger.id, "firings", 10).items).toMatchObject([{ data: occurrence.data }]);
});

it("notifies once after the outermost commit and never for a rolled-back transaction", () => {
  const db = new Database(":memory:");
  onTestFinished(() => {
    db.close();
  });
  const changed = vi.fn<(schedules: boolean) => void>();
  const ledger = createLedger(db, changed);
  const schedule = { type: "cron.tick", config: { cron: "* * * * *", timeZone: "UTC" } } as const;
  const tick = ledger.create(project, "tick", schedule, { idempotent: false }).trigger;
  const draft = ledger.create(project, "draft", anyThread, { idempotent: false }).trigger;

  expect(() =>
    ledger.atomic(() => {
      ledger.enable(project, tick.id, 1, true);
      ledger.pause(true);
      throw new Error("rollback");
    }),
  ).toThrow("rollback");
  expect(changed).not.toHaveBeenCalled();
  expect(ledger.paused()).toBe(false);
  expect(ledger.get(project, tick.id).enabled).toBe(false);

  ledger.atomic(() => {
    ledger.enable(project, draft.id, 1, true);
    ledger.atomic(() => ledger.enable(project, tick.id, 1, true));
    expect(changed).not.toHaveBeenCalled();
  });
  expect(changed.mock.calls).toEqual([[true]]);

  changed.mockClear();
  ledger.pause(true);
  expect(changed.mock.calls).toEqual([[false]]);
});

it("opens its own schema again but refuses storage from another schema version", () => {
  const { db, ledger } = openLedger();
  activate(ledger, "threads");
  expect(createLedger(db).get(project, "threads").enabled).toBe(true);

  db.exec("PRAGMA user_version = 0");
  expect(() => createLedger(db)).toThrow("unsupported_storage_version");
  db.exec("PRAGMA user_version = 1");
  expect(() => createLedger(db)).toThrow("unsupported_storage_version");
  expect(db.pragma("user_version", { simple: true })).toBe(1);
  db.exec("PRAGMA user_version = 2");
  expect(createLedger(db).get(project, "threads").enabled).toBe(true);
});

it("creates every table under the storage version, so no module adds its own", () => {
  const { db } = openLedger();
  const tables = db
    .prepare<[], { name: string }>("SELECT name FROM sqlite_schema WHERE type IN ('table', 'view') ORDER BY name")
    .all()
    .map(({ name }) => name);
  expect(tables).toEqual([
    "current_workers",
    "factory_sources",
    "trigger_action_budget",
    "trigger_decisions",
    "trigger_deliveries",
    "trigger_events",
    "trigger_plans",
    "trigger_receipts",
    "trigger_resources",
    "trigger_revisions",
    "trigger_state",
    "trigger_subscription_grants",
    "trigger_trace_context",
    "trigger_webhooks",
    "triggers",
    "worker_library",
    "worker_links",
    "worker_pins",
    "worker_runs",
    "workers",
  ]);
});

it("prunes through the index of rows that still hold a payload, never the checkpoints", () => {
  const { db, ledger } = openLedger();
  let now = Date.parse("2026-12-12T06:00:00Z");
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  onTestFinished(() => clock.mockRestore());
  const trigger = activate(ledger, "all");
  ledger.ingest(thread("old"), project);
  now += 31 * day;
  ledger.ingest(thread("new"), project);
  // The expired row is now a checkpoint outside the index. It still deduplicates.
  const live = "SELECT count(*) AS n FROM trigger_events INDEXED BY trigger_events_live WHERE payload IS NOT NULL";
  expect(db.prepare<[], { n: number }>(live).get()?.n).toBe(1);
  ledger.ingest(thread("old"), project);
  expect(ledger.tail()).toBe(2);
  expect(ledger.page(trigger.id, 1, 1, 10).items).toMatchObject([{ event: stored(thread("new")) }]);
  // Every retention statement is pinned to that index, so none can fall back to a table scan.
  db.exec("DROP INDEX trigger_events_live");
  expect(() => createLedger(db)).toThrow("trigger_events_live");
});
