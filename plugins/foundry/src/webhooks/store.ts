import { credentialBytes } from "./verify";
import { randomUUID } from "node:crypto";
import { statSync, chmodSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { TriggerError } from "../core/errors";
import { external } from "../core/sources";
import {
  gatewayOrigin,
  unmappedFilters,
  permits,
  storedHook,
  delivery,
  type Delivery,
  type Hook,
  type StoredHook,
} from "../core/webhooks";
import type { ManagementInput } from "../management-contract";
import type { Ledger, WebhookStore } from "../ports";

type Save = ManagementInput<"webhooks.save">;
type Target = ManagementInput<"webhooks.remove">;
type Row = { value: string };
const parse = (row: Row) => storedHook.parse(JSON.parse(row.value));
const lifetime = 7 * 86400000;

export function createWebhookStore(
  bb: BbPluginApi,
  ledger: Pick<Ledger, "atomic" | "bindings" | "disableBound">,
  cancel: (id: string) => void,
  changed: () => void,
): WebhookStore {
  const db = bb.storage.database();
  const gateway = bb.settings.define({
    webhookOrigin: { type: "string", label: "Public webhook gateway origin (optional HTTPS URL)", default: "" },
  });
  gateway.onChange(changed);
  /** The configured HTTPS origin, or undefined when it is unset or invalid. */
  async function origin() {
    return gatewayOrigin.safeParse((await gateway.get()).webhookOrigin).data;
  }
  async function directory() {
    const base = await origin();
    return base ? list().map((h) => ({ ...h, url: base + h.path })) : list();
  }
  // An optional grace period only lives in this plugin instance. Reload always revokes the old key.
  const overlaps = new Map<string, { key: string; until: number; timer: NodeJS.Timeout }>();
  function revoke(id: string) {
    const entry = overlaps.get(id);
    if (entry) clearTimeout(entry.timer);
    overlaps.delete(id);
  }
  function previous(id: string) {
    const entry = overlaps.get(id);
    if (entry && entry.until > Date.now()) return entry;
    revoke(id);
    return undefined;
  }
  bb.background.service("webhook-rotation", {
    start(signal) {
      if (signal.aborted) return;
      return new Promise<void>((resolve) =>
        signal.addEventListener(
          "abort",
          () => {
            for (const id of overlaps.keys()) revoke(id);
            resolve();
          },
          { once: true },
        ),
      );
    },
  });
  // Count refusals in memory only. Public requests never create keys or wake the panel on failure.
  const refused = new Map<string, number>();
  const dir = join(bb.storage.experimental_directory(), "webhook-credentials");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const one = db.prepare<[string], Row>("SELECT value FROM trigger_webhooks WHERE id=?");
  const all = db.prepare<[], Row>(
    "SELECT value FROM trigger_webhooks ORDER BY json_extract(value,'$.settings.label') COLLATE NOCASE",
  );
  const recent = db.prepare<[string, number], Row>(
    "SELECT value FROM trigger_deliveries WHERE webhookId=? AND receivedAt>? ORDER BY seq DESC LIMIT 20",
  );
  const prune = db.prepare<[number]>("DELETE FROM trigger_deliveries WHERE receivedAt<=?");
  const trim = db.prepare<[string, string]>(
    "DELETE FROM trigger_deliveries WHERE webhookId=? AND seq <= (SELECT seq FROM trigger_deliveries WHERE webhookId=? ORDER BY seq DESC LIMIT 1 OFFSET 20)",
  );
  const insert = db.prepare<[string, number, string]>(
    "INSERT INTO trigger_deliveries(webhookId,receivedAt,value) VALUES(?,?,?)",
  );
  const put = db.prepare<[string, string]>(
    "INSERT INTO trigger_webhooks VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
  );
  const clear = db.prepare<[string]>("DELETE FROM trigger_deliveries WHERE webhookId=?");
  const remove = db.prepare<[string]>("DELETE FROM trigger_webhooks WHERE id=?");
  function forget(file: string) {
    try {
      unlinkSync(join(dir, file));
    } catch {
      bb.log.warn("Webhook credential cleanup deferred.");
    }
  }
  const live = new Set(all.all().map((row) => parse(row).credential));
  for (const file of readdirSync(dir))
    if (storedHook.shape.credential.safeParse(file).success && !live.has(file)) forget(file);
  prune.run(Date.now() - lifetime);

  function find(id: string) {
    const row = one.get(id);
    return row && parse(row);
  }
  function current(target: Target) {
    const hook = find(target.id);
    if (!hook || hook.generation !== target.generation) throw new TriggerError("revision_conflict");
    return hook;
  }
  function configured(hook: StoredHook) {
    try {
      return statSync(join(dir, hook.credential)).size > 0;
    } catch {
      return false;
    }
  }
  function secret(hook: StoredHook) {
    try {
      return readFileSync(join(dir, hook.credential), "utf8") || undefined;
    } catch {
      return undefined;
    }
  }
  function update(hook: StoredHook, reset = false) {
    const { id, generation } = hook;
    if (hook.enabled && !secret(hook)) throw new TriggerError("webhook_required");
    const detached = ledger.disableBound(
      id,
      (trigger) =>
        hook.enabled && hook.settings.scopes.some((s) => permits(s, trigger.projectId, trigger.type, trigger.config)),
    );
    for (const triggerId of detached) cancel(triggerId);
    if (reset) {
      clear.run(id);
      refused.delete(id);
    }
    put.run(id, JSON.stringify(hook));
    return { id, generation };
  }
  function save({ target, settings, secret: value, overlap }: Save, options: { id?: string } = {}) {
    const prior = target && current(target);
    if (options.id !== undefined && (prior || find(options.id))) throw new TriggerError("invalid_config");
    if (prior && JSON.stringify(prior.settings.custom) !== JSON.stringify(settings.custom))
      throw new TriggerError("invalid_config");
    if (prior && prior.settings.provider !== settings.provider) throw new TriggerError("invalid_config");
    if (!prior && all.all().length >= 100) throw new TriggerError("webhook_limit");
    if (!prior && !value) throw new TriggerError("webhook_required");
    // The input schema already requires a target and a new signing secret for an overlap.
    const oldKey = overlap && prior?.enabled ? secret(prior) : undefined;
    if (overlap && (!oldKey || JSON.stringify(settings.scopes) !== JSON.stringify(prior?.settings.scopes)))
      throw new TriggerError("invalid_config");
    const credential = value ? randomUUID() : prior?.credential;
    const hook = storedHook.parse({
      id: prior?.id ?? options.id ?? randomUUID(),
      generation: (prior?.generation ?? 0) + 1,
      settings,
      credential,
      enabled: prior?.enabled ?? false,
    });
    if (value) {
      const bytes = credentialBytes(value, settings.custom);
      for (const row of all.all()) {
        const existing = parse(row);
        for (const priorKey of [secret(existing), previous(existing.id)?.key]) {
          if (priorKey && (priorKey === value || bytes.equals(credentialBytes(priorKey, existing.settings.custom)))) {
            throw new TriggerError("credential_reused");
          }
        }
      }
      writeFileSync(join(dir, hook.credential), value, { mode: 0o600, flag: "wx", flush: true });
    }
    try {
      ledger.atomic(() => update(hook, Boolean(value)));
    } catch (error) {
      if (value) forget(hook.credential);
      throw error;
    }
    revoke(hook.id);
    if (oldKey) {
      const duration = 10 * 60_000;
      const timer = setTimeout(() => {
        revoke(hook.id);
        changed();
      }, duration);
      timer.unref();
      overlaps.set(hook.id, { key: oldKey, until: Date.now() + duration, timer });
    }
    if (prior && value) forget(prior.credential);
    changed();
    return { id: hook.id, generation: hook.generation };
  }
  function list(): Hook[] {
    // Pruning happens at startup and on record. Reads filter expired rows without writing.
    const cutoff = Date.now() - lifetime;
    return all.all().map((row) => {
      const hook = parse(row);
      const { id, generation, enabled, settings } = hook;
      const grace = previous(id);
      const history = recent.all(id, cutoff).map((item) => delivery.parse(JSON.parse(item.value)));
      const latest = history.find((d) => !d.previousKey);
      const triggers = ledger.bindings(id).map(({ id, name, projectId, enabled, archived }) => ({
        id,
        name,
        projectId,
        enabled,
        archived: Boolean(archived),
      }));
      return {
        id,
        generation,
        enabled,
        settings,
        triggers,
        ...(grace && { overlapUntil: new Date(grace.until).toISOString() }),
        refused: refused.get(id) ?? 0,
        path: "/hooks/" + id,
        recent: history,
        health: {
          configured: configured(hook),
          lastVerifiedAt: history.find((d) => !d.previousKey && d.outcome !== "error")?.at ?? null,
          lastErrorAt: latest?.outcome === "error" ? latest.at : null,
        },
      };
    });
  }
  return {
    find,
    previousKey: (id: string) => previous(id)?.key,
    secret,
    save,
    list,
    directory,
    origin,
    publicUrl: async (id, initialOrigin) => {
      let base = await origin();
      if (initialOrigin) {
        const proposed = gatewayOrigin.parse(initialOrigin);
        if (base && base !== proposed) throw new TriggerError("webhook_origin_changed");
        if (!base) {
          const saved = await gateway.experimental_set({ webhookOrigin: proposed });
          base = gatewayOrigin.parse(saved.webhookOrigin);
        }
      }
      return base && base + "/hooks/" + id;
    },
    refuse(id: string) {
      refused.set(id, (refused.get(id) ?? 0) + 1);
    },
    enable(target: Target & { enabled: boolean }) {
      const hook = current(target);
      const result = ledger.atomic(() => update({ ...hook, enabled: target.enabled, generation: hook.generation + 1 }));
      revoke(hook.id);
      changed();
      return result;
    },
    remove(target: Target) {
      const hook = current(target);
      if (hook.enabled || ledger.bindings(hook.id).length) throw new TriggerError("webhook_in_use");
      remove.run(hook.id);
      revoke(hook.id);
      refused.delete(hook.id);
      forget(hook.credential);
      changed();
      return true;
    },
    record(id: string, result: Delivery) {
      insert.run(id, Date.now(), JSON.stringify(result));
      trim.run(id, id);
      prune.run(Date.now() - lifetime);
    },
    check({ projectId: project, type, config, webhookId: id }, { active = false, automatic = false } = {}) {
      if (!external(type)) {
        if (id !== undefined) throw new TriggerError("invalid_config");
        return;
      }
      const hook = id && find(id);
      if (
        !hook ||
        (active && (!hook.enabled || !secret(hook))) ||
        !hook.settings.scopes.some((s) => permits(s, project, type, config))
      )
        throw new TriggerError("webhook_required");
      if (unmappedFilters(hook.settings.custom, config).length) throw new TriggerError("unmapped_filter");
      if (automatic && hook.settings.custom?.auth === "bearer") throw new TriggerError("bearer_review");
    },
  };
}
