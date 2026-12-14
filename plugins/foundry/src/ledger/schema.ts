import type Database from "better-sqlite3";
import { pendingReceipt } from "../core/tasks";

/** SQLite schema version, independent of the npm package version. */
const storageVersion = 2;

export function createSchema(db: Database.Database) {
  const { user_version: version } = db.prepare<[], { user_version: number }>("PRAGMA user_version").get() ?? {
    user_version: 0,
  };
  if (version === storageVersion) return;
  const existing = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'triggers'").get();
  if (version !== 0 || existing)
    throw new Error(
      "unsupported_storage_version: Foundry cannot open this database. Back it up before starting with an empty database.",
    );
  db.exec(`
    CREATE TABLE trigger_state (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      paused INTEGER NOT NULL DEFAULT 0,
      tail INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO trigger_state (singleton) VALUES (1);

    CREATE TABLE triggers (
      id TEXT PRIMARY KEY NOT NULL,
      projectId TEXT NOT NULL,
      name TEXT NOT NULL,
      displayName TEXT,
      type TEXT NOT NULL,
      route TEXT NOT NULL,
      revision INTEGER NOT NULL,
      enabled INTEGER NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0,
      templateId TEXT,
      templateVersion INTEGER,
      UNIQUE (projectId, name)
    );
    CREATE INDEX trigger_routes ON triggers (route, projectId);
    CREATE TABLE trigger_revisions (
      triggerId TEXT NOT NULL REFERENCES triggers (id),
      revision INTEGER NOT NULL,
      config TEXT NOT NULL,
      webhookId TEXT,
      prunedThrough INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (triggerId, revision)
    );
    CREATE INDEX trigger_bindings ON trigger_revisions (webhookId, triggerId, revision);

    CREATE TABLE trigger_events (
      seq INTEGER PRIMARY KEY,
      projectId TEXT NOT NULL,
      eventId TEXT NOT NULL,
      type TEXT NOT NULL,
      subject TEXT NOT NULL,
      webhookId TEXT,
      receivedAt INTEGER NOT NULL,
      payload TEXT,
      duplicateCount INTEGER NOT NULL DEFAULT 0,
      UNIQUE (projectId, eventId)
    );
    CREATE INDEX trigger_events_age ON trigger_events (receivedAt);
    -- Retention reads only rows that still hold a payload, never the deduplication checkpoints.
    CREATE INDEX trigger_events_live ON trigger_events (seq, receivedAt) WHERE payload IS NOT NULL;
    CREATE INDEX trigger_events_retained ON trigger_events (projectId, type, webhookId, seq) WHERE payload IS NOT NULL;

    CREATE TABLE trigger_decisions (
      seq INTEGER PRIMARY KEY,
      eventSeq INTEGER NOT NULL REFERENCES trigger_events (seq),
      triggerId TEXT NOT NULL,
      revision INTEGER NOT NULL,
      reason TEXT NOT NULL,
      firingSeq INTEGER UNIQUE,
      UNIQUE (eventSeq, triggerId),
      FOREIGN KEY (triggerId, revision) REFERENCES trigger_revisions (triggerId, revision)
    );
    CREATE INDEX trigger_decisions_timeline ON trigger_decisions (triggerId, seq);
    CREATE INDEX trigger_decisions_feed
      ON trigger_decisions (triggerId, revision, firingSeq) WHERE firingSeq IS NOT NULL;

    CREATE TABLE trigger_plans (
      triggerId TEXT NOT NULL,
      revision INTEGER NOT NULL,
      plan TEXT NOT NULL,
      PRIMARY KEY (triggerId, revision),
      FOREIGN KEY (triggerId, revision) REFERENCES trigger_revisions (triggerId, revision) ON DELETE CASCADE
    );
    CREATE TABLE trigger_receipts (
      seq INTEGER PRIMARY KEY REFERENCES trigger_decisions (firingSeq) ON DELETE CASCADE,
      receipt TEXT NOT NULL,
      queued INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX queued_tasks ON trigger_receipts (seq) WHERE queued = 1;
    -- Queue a firing of a revision with an automatic plan in the same transaction that records it.
    CREATE TRIGGER queue_tasks AFTER INSERT ON trigger_decisions
      WHEN NEW.firingSeq IS NOT NULL AND EXISTS (
        SELECT 1 FROM trigger_plans WHERE triggerId = NEW.triggerId AND revision = NEW.revision
          AND json_extract(plan, '$.mode') = 'automatic'
      )
      BEGIN
        INSERT INTO trigger_receipts (seq, receipt, queued) VALUES (NEW.firingSeq, '${JSON.stringify(pendingReceipt)}', 1);
      END;
    CREATE TABLE trigger_action_budget (
      bucket TEXT PRIMARY KEY,
      hour INTEGER NOT NULL,
      used INTEGER NOT NULL
    );

    CREATE TABLE trigger_trace_context (
      firingSeq INTEGER PRIMARY KEY REFERENCES trigger_decisions (firingSeq) ON DELETE CASCADE,
      traceId TEXT NOT NULL,
      spanId TEXT NOT NULL,
      traceFlags INTEGER NOT NULL
    );

    CREATE TABLE trigger_subscription_grants (
      subscription_id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL,
      trigger_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      plugin_id TEXT NOT NULL,
      start_after INTEGER NOT NULL,
      cursor_key TEXT NOT NULL,
      last_read_at TEXT,
      UNIQUE (project_id, trigger_id, revision, plugin_id)
    );
    CREATE INDEX trigger_subscription_grants_caller ON trigger_subscription_grants (project_id, plugin_id);

    CREATE TABLE trigger_webhooks (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE trigger_deliveries (
      seq INTEGER PRIMARY KEY,
      webhookId TEXT NOT NULL REFERENCES trigger_webhooks (id) ON DELETE CASCADE,
      receivedAt INTEGER NOT NULL,
      value TEXT NOT NULL
    );
    CREATE INDEX deliveries_by_hook ON trigger_deliveries (webhookId, seq);
    CREATE INDEX deliveries_by_age ON trigger_deliveries (receivedAt);
    CREATE TABLE trigger_resources (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL,
      type TEXT NOT NULL,
      route TEXT NOT NULL,
      label TEXT NOT NULL,
      config TEXT NOT NULL,
      UNIQUE (projectId, type, route)
    );

    CREATE TABLE worker_library (name TEXT, revision INTEGER, body TEXT NOT NULL, PRIMARY KEY (name, revision));
    CREATE TABLE worker_pins (project TEXT, name TEXT, revision INTEGER NOT NULL, PRIMARY KEY (project, name));
    CREATE TABLE workers (
      project TEXT,
      name TEXT,
      revision INTEGER,
      token TEXT UNIQUE,
      body TEXT NOT NULL,
      PRIMARY KEY (project, name, revision)
    );
    CREATE VIEW current_workers AS SELECT * FROM workers w
      WHERE revision = (SELECT max(revision) FROM workers WHERE project = w.project AND name = w.name);
    CREATE TABLE factory_sources (project TEXT PRIMARY KEY, root TEXT NOT NULL, digest TEXT NOT NULL);
    CREATE TABLE worker_links (
      project TEXT,
      triggerId TEXT,
      triggerRevision INTEGER,
      startSeq INTEGER,
      body TEXT,
      PRIMARY KEY (project, triggerId)
    );
    CREATE TABLE worker_runs (
      project TEXT,
      id TEXT,
      created INTEGER,
      thread TEXT UNIQUE,
      effect TEXT UNIQUE,
      body TEXT,
      PRIMARY KEY (project, id)
    );
    CREATE INDEX worker_latest ON worker_runs (project, json_extract(body, '$.name'), created DESC);
    CREATE INDEX worker_history ON worker_runs (project, created);
    PRAGMA user_version = ${storageVersion};
  `);
}
