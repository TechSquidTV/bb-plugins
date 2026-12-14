import Database from "better-sqlite3";
import { onTestFinished } from "vite-plus/test";
import type { Definition } from "../src/core/sources";
import { eventId } from "../src/core/ids";
import { createLedger } from "../src/ledger";
import type { Ledger } from "../src/ports";
import type { Occurrence } from "../src/core/sources";

export const project = "proj_main";
export const otherProject = "proj_other";
export const day = 24 * 60 * 60 * 1000;
export const anyThread: Definition = { type: "bb.thread.created", config: {} };
export const codex: Definition = { type: "bb.thread.created", config: { providerId: "codex" } };

export function openLedger(snapshot?: Buffer) {
  const db = new Database(snapshot ?? ":memory:");
  onTestFinished(() => {
    db.close();
  });
  return { db, ledger: createLedger(db) };
}

type ThreadOccurrence = Extract<Occurrence, { type: "bb.thread.created" }>;

export function thread(key: string, providerId = "codex", scope: "child" | "root" = "root"): ThreadOccurrence {
  return {
    type: "bb.thread.created",
    key: `thr_${key}`,
    subject: `thr_${key}`,
    occurredAt: "2026-12-12T06:00:00.000Z",
    data: { providerId, scope },
  };
}

/** The stored event an occurrence becomes in a project. */
export function stored({ key, ...occurrence }: Occurrence, projectId = project) {
  return { ...occurrence, id: eventId(occurrence.type, projectId, key), projectId, schemaVersion: 1 };
}

export function activate(
  ledger: Ledger,
  name: string,
  definition: Definition = anyThread,
  projectId = project,
  webhookId?: string,
) {
  const { id, revision } = ledger.create(projectId, name, definition, { idempotent: false, webhookId }).trigger;
  return ledger.enable(projectId, id, revision, true);
}
