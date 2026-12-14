import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { TriggerError } from "../core/errors";
import type { Ledger } from "../ports";
import type { createStore } from "./store";
import { parseFactory, formatWorker } from "./ofs";
import { repository } from "./repository";
import { fileContent, type ChangePrimary, type Definition, type Worker } from "./contract";

function conflict(): never {
  throw new TriggerError("factory_changed");
}
export function createSync(bb: BbPluginApi, ledger: Ledger, store: ReturnType<typeof createStore>) {
  const db = bb.storage.database();
  const find = db.prepare<[string], { root: string; digest: string }>(
    "SELECT root,digest FROM factory_sources WHERE project=?",
  );
  async function read(project: string) {
    const repo = await repository(bb, project);
    const tree = await repo.read();
    const digest = createHash("sha256")
      .update(JSON.stringify([repo.source, Object.entries(tree).sort(([a], [b]) => a.localeCompare(b))]))
      .digest("hex");
    return { root: repo.source, location: repo.location, target: repo.target, tree, digest };
  }
  async function check(project: string) {
    const bound = find.get(project);
    if (bound && (await read(project)).digest !== bound.digest) conflict();
  }
  async function sync(project: string, approval?: string) {
    const { root, location, target, tree, digest } = await read(project);
    const { workers, automations } = parseFactory(tree);
    if (automations.length) throw new TriggerError("unsupported_factory");
    const bound = find.get(project);
    if (bound && bound.root !== root) conflict();
    const current = store.list(project);
    if (current.some((w) => !workers.some((next) => next.name === w.name))) conflict();
    const byName = new Map(current.map((w) => [w.name, w]));
    const changes = workers
      .map((next) => {
        const local = byName.get(next.name)?.execution;
        return local ? { ...next, execution: local } : next;
      })
      .filter((next) => {
        const previous = byName.get(next.name);
        return !previous || !isDeepStrictEqual(previous, { ...next, revision: previous.revision });
      });
    const token = createHash("sha256")
      .update(JSON.stringify([digest, current.map((w) => [w.name, w.revision])]))
      .digest("hex");
    if (approval !== undefined) {
      if (approval !== token) conflict();
      ledger.atomic(() => {
        store.saveRevisions(
          project,
          changes.map((next) => ({
            ...next,
            revision: (byName.get(next.name)?.revision ?? 0) + 1,
          })),
        );
        db.prepare("INSERT OR REPLACE INTO factory_sources VALUES(?,?,?)").run(project, root, digest);
      });
    }
    return {
      root: location,
      targets: Object.fromEntries(Object.keys(tree).map((path) => [path, target(path)])),
      token,
      changes,
    };
  }
  async function commit(project: string, revisions: [Worker] | [Worker, Worker], pin?: number) {
    const bound = find.get(project);
    if (!bound) return store.saveRevisions(project, revisions, pin);
    const before = await read(project);
    if (before.digest !== bound.digest || find.get(project)?.digest !== bound.digest) conflict();
    const updated = { ...before.tree };
    const writes = [];
    for (const next of revisions) {
      const old = next.revision > 1 ? store.get(project, next.name, next.revision - 1) : undefined;
      const key = "workers/" + next.name + "/worker.md";
      const prior = before.tree[key];
      if (!old && prior !== undefined) conflict();
      const content = formatWorker(next);
      if (old && formatWorker(old) === content) continue;
      if (!fileContent.safeParse(content).success) throw new TriggerError("factory_file_size");
      updated[key] = content;
      writes.push({ key, content, prior });
    }
    const [first, second] = writes;
    if (!first) return store.saveRevisions(project, revisions, pin);
    parseFactory(updated);
    const repo = await repository(bb, project);
    if (repo.source !== bound.root) conflict();
    await repo.writeWorker(first.key, first.content, first.prior);
    if (second) {
      try {
        await repo.writeWorker(second.key, second.content, second.prior);
      } catch {
        // A remote write may have succeeded despite a lost response. Only undo a confirmed partial swap.
        const observed = await read(project);
        if (
          observed.root === bound.root &&
          first.prior !== undefined &&
          observed.tree[second.key] === second.prior &&
          observed.tree[first.key] === first.content
        )
          await repo.writeWorker(first.key, first.prior, first.content);
        conflict();
      }
    }
    const after = await read(project);
    if (!isDeepStrictEqual(updated, after.tree) || after.root !== bound.root) conflict();
    ledger.atomic(() => {
      if (find.get(project)?.digest !== bound.digest) conflict();
      store.saveRevisions(project, revisions, pin);
      db.prepare("UPDATE factory_sources SET digest=? WHERE project=?").run(after.digest, project);
    });
  }
  const linked = (project: string) => !!find.get(project);
  return {
    sync,
    check,
    linked,
    async primary(this: void, { projectId, current, next, linked: expectedLink }: ChangePrimary) {
      if (expectedLink !== linked(projectId)) conflict();
      const { previousRole, ...old } = store.get(projectId, current.name, current.revision);
      const chosen = store.get(projectId, next.name, next.revision);
      if (old.role !== "foreman" || chosen.role === "foreman") throw new TriggerError("revision_conflict");
      await commit(projectId, [
        { ...old, role: previousRole ?? "custom", revision: old.revision + 1 },
        {
          ...chosen,
          ...(chosen.role !== "custom" && { previousRole: chosen.role }),
          role: "foreman",
          revision: chosen.revision + 1,
        },
      ]);
      return true as const;
    },
    async save(this: void, project: string, def: Definition, expected: number, pin?: number) {
      const old = expected ? store.get(project, def.name, expected) : undefined;
      if (old && (old.role !== def.role || old.previousRole !== def.previousRole)) conflict();
      const next = { ...def, revision: expected + 1 };
      await commit(project, [next], pin);
      return next;
    },
  };
}
