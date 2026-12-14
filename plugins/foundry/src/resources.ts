import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { TriggerError } from "./core/errors";
import { resourceConfig, resourceKind, resourceSources } from "./core/resources";
import { route } from "./core/sources";
import type { ManagementInput } from "./management-contract";
import type { Ledger } from "./ports";

type SaveResource = ManagementInput<"resources.save">;
type Row = { id: string; route: string; label: string; config: string };
const maxResources = 100;

/** SQLite NOCASE order: ASCII letters fold, everything else compares by code unit. */
function nocase(a: string, b: string) {
  const fold = (text: string) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const [left, right] = [fold(a), fold(b)];
  return left < right ? -1 : left > right ? 1 : 0;
}

export function createResources(db: Database.Database, ledger: Pick<Ledger, "ofTypes">) {
  const save = db.prepare<[string, string, string, string, string, string], { id: string }>(`
    INSERT INTO trigger_resources (id,projectId,type,route,label,config) VALUES(?,?,?,?,?,?)
    ON CONFLICT(projectId,type,route) DO UPDATE SET label=excluded.label RETURNING id`);
  const remove = db.prepare<[string, string]>("DELETE FROM trigger_resources WHERE projectId=? AND id=?");
  const list = db.prepare<[string, string, number], Row>(
    "SELECT id, route, label, config FROM trigger_resources WHERE projectId=? AND type=? ORDER BY label COLLATE NOCASE, id LIMIT ?",
  );
  const count = db.prepare<[string, string], { total: number }>(
    "SELECT count(*) AS total FROM trigger_resources WHERE projectId=? AND type=?",
  );
  const write = db.transaction(({ projectId, type, label, config }: SaveResource) => {
    const parsed = resourceConfig(type).safeParse(config);
    if (!parsed.success) throw new TriggerError("invalid_config");
    const result = save.get(
      randomUUID(),
      projectId,
      type,
      route(type, parsed.data, ""),
      label,
      JSON.stringify(parsed.data),
    );
    if (!result || (count.get(projectId, type)?.total ?? 0) > maxResources) throw new TriggerError("resource_limit");
    return result;
  });
  return {
    save: (input: SaveResource) => write.immediate({ ...input, type: resourceKind(input.type) }),
    remove: (projectId: string, id: string) => ({ removed: remove.run(projectId, id).changes === 1 }),
    /** Saved resources first, then resources that triggers use without a saved entry, named by a trigger. */
    list(projectId: string, requested: SaveResource["type"]) {
      const type = resourceKind(requested);
      const schema = resourceConfig(type);
      const saved = list.all(projectId, type, maxResources);
      const known = new Set(saved.map((row) => row.route));
      const used = new Map<string, { label: string; config: Record<string, string> }>();
      for (const trigger of ledger.ofTypes(projectId, resourceSources(type))) {
        const config = schema.strip().parse(trigger.config);
        const key = route(type, config, "");
        const prior = used.get(key);
        if (!known.has(key) && (!prior || trigger.name < prior.label)) used.set(key, { label: trigger.name, config });
      }
      const unsaved = [...used.values()].sort((a, b) => nocase(a.label, b.label));
      return {
        items: [
          ...saved.map(({ id, label, config }) => ({ id, label, config: schema.parse(JSON.parse(config)) })),
          ...unsaved,
        ].slice(0, maxResources),
      };
    },
  };
}
