import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { experimental_PluginRpcRefusal, type BbPluginApi, type ExperimentalPluginRpcCaller } from "@get-bb/plugin-sdk";
import { TriggerError } from "./core/errors";
import type { Trigger } from "./core/model";
import { subscriptionId } from "./core/ids";
import { id as idSchema } from "./core/schema";
import { eventFields, sources } from "./core/sources";
import { describeSource } from "./core/variables";
import { maxPageItems } from "./core/views";
import { cursorExpired, maxPageBytes, readerContract, readerMethods } from "./contract";
import { RetentionGap, type Grants, type Ledger } from "./ports";

type GrantRow = {
  subscriptionId: string;
  projectId: string;
  triggerId: string;
  revision: number;
  pluginId: string;
  startAfter: number;
  cursorKey: string;
  lastReadAt: string | null;
};
type ReaderLedger = Pick<Ledger, "get" | "paused" | "page" | "tail">;

const grantColumns = `
  subscription_id AS subscriptionId, project_id AS projectId, trigger_id AS triggerId,
  revision, plugin_id AS pluginId, start_after AS startAfter, cursor_key AS cursorKey,
  last_read_at AS lastReadAt
`;

function refuse(code: "forbidden" | "conflict" | "invalid" | "not_found", message: string): never {
  throw new experimental_PluginRpcRefusal({ code, message });
}

/** The granted trigger, or undefined when it no longer exists. Other failures propagate. */
function grantedTrigger(ledger: ReaderLedger, grant: GrantRow): Trigger | undefined {
  try {
    return ledger.get(grant.projectId, grant.triggerId);
  } catch (error) {
    if (error instanceof TriggerError && error.code === "trigger_not_found") return undefined;
    throw error;
  }
}

function callerPluginId(caller: ExperimentalPluginRpcCaller): string {
  if (caller.kind !== "plugin") refuse("forbidden", "plugin_caller_required");
  return caller.pluginId;
}

const cursorAlgorithm = "aes-256-gcm";
const nonceBytes = 12;
const positionBytes = 8;
const tagBytes = 16;

function cursorFor(key: string, after: number): string {
  const nonce = randomBytes(nonceBytes);
  const position = Buffer.alloc(positionBytes);
  position.writeBigUInt64BE(BigInt(after));
  const cipher = createCipheriv(cursorAlgorithm, Buffer.from(key, "base64url"), nonce, { authTagLength: tagBytes });
  return Buffer.concat([nonce, cipher.update(position), cipher.final(), cipher.getAuthTag()]).toString("base64url");
}

// The first position is immutable and already stored on the grant. Its
// random subscription ID identifies it without exposing the ledger offset.
function initialCursor(grant: GrantRow): string {
  return `start.${grant.subscriptionId}`;
}

function cursorPosition(grant: GrantRow, cursor: string): number {
  if (cursor === initialCursor(grant)) return grant.startAfter;
  const token = Buffer.from(cursor, "base64url");
  const tagOffset = nonceBytes + positionBytes;
  if (token.length === tagOffset + tagBytes && token.toString("base64url") === cursor) {
    try {
      const decipher = createDecipheriv(
        cursorAlgorithm,
        Buffer.from(grant.cursorKey, "base64url"),
        token.subarray(0, nonceBytes),
        { authTagLength: tagBytes },
      );
      decipher.setAuthTag(token.subarray(tagOffset));
      const position = Buffer.concat([decipher.update(token.subarray(nonceBytes, tagOffset)), decipher.final()]);
      const after = Number(position.readBigUInt64BE());
      if (Number.isSafeInteger(after) && after >= grant.startAfter) return after;
    } catch {
      // Authentication failures share the invalid-cursor response.
    }
  }
  refuse("invalid", "invalid_cursor");
}

function grantState(ledger: ReaderLedger, trigger: Trigger, revision: number): "active" | "suspended" {
  return trigger.revision === revision && trigger.enabled && !ledger.paused() ? "active" : "suspended";
}

function subscriptionView(ledger: ReaderLedger, trigger: Trigger, grant: GrantRow) {
  return {
    subscriptionId: grant.subscriptionId,
    triggerId: grant.triggerId,
    revision: grant.revision,
    projectId: grant.projectId,
    pluginId: grant.pluginId,
    lastReadAt: grant.lastReadAt,
    state: grantState(ledger, trigger, grant.revision),
  };
}

function pageLedger(ledger: ReaderLedger, grant: GrantRow, after: number, limit: number) {
  try {
    return ledger.page(grant.triggerId, grant.revision, after, limit);
  } catch (error) {
    if (!(error instanceof RetentionGap)) throw error;
    const recovery = {
      oldestCursor: cursorFor(grant.cursorKey, error.oldest),
      tailCursor: cursorFor(grant.cursorKey, error.tail),
    };
    throw new experimental_PluginRpcRefusal({
      code: "conflict",
      message: cursorExpired,
      issues: Object.entries(recovery).map(([field, message]) => ({ path: [field], message })),
    });
  }
}

/** Serve the plugin reader contract and store grants. Grants only permit reads. */
export function registerReader(bb: BbPluginApi, ledger: ReaderLedger): Grants {
  const db = bb.storage.database();
  const findGrant = db.prepare<[string, string], GrantRow>(`
    SELECT ${grantColumns} FROM trigger_subscription_grants WHERE subscription_id = ? AND plugin_id = ?
  `);
  const findExactGrant = db.prepare<[string, string, number, string], GrantRow>(`
    SELECT ${grantColumns} FROM trigger_subscription_grants
    WHERE project_id = ? AND trigger_id = ? AND revision = ? AND plugin_id = ?
  `);
  const callerGrants = db.prepare<[string, string], GrantRow>(`
    SELECT ${grantColumns} FROM trigger_subscription_grants WHERE project_id = ? AND plugin_id = ? ORDER BY subscription_id
  `);
  const triggerGrants = db.prepare<[string, string], GrantRow>(`
    SELECT ${grantColumns} FROM trigger_subscription_grants WHERE project_id = ? AND trigger_id = ? ORDER BY revision, plugin_id
  `);
  const readerCounts = db.prepare<[string], { id: string; count: number }>(`
    SELECT g.trigger_id AS id, count(*) AS count FROM trigger_subscription_grants g
    JOIN json_each(?) AS t ON g.trigger_id = json_extract(t.value, '$.id')
      AND g.revision = json_extract(t.value, '$.revision') AND g.project_id = json_extract(t.value, '$.projectId')
    GROUP BY g.trigger_id
  `);
  const insert = db.prepare<GrantRow>(`
    INSERT INTO trigger_subscription_grants
      (subscription_id, project_id, trigger_id, revision, plugin_id, start_after, cursor_key)
    VALUES (@subscriptionId, @projectId, @triggerId, @revision, @pluginId, @startAfter, @cursorKey)
  `);
  const revoke = db.prepare<[string, string, string | null, string | null]>(`
    DELETE FROM trigger_subscription_grants WHERE project_id = ? AND subscription_id = ? AND (? IS NULL OR trigger_id = ?)
  `);
  const recordRead = db.prepare<[string, string]>(
    "UPDATE trigger_subscription_grants SET last_read_at = ? WHERE subscription_id = ?",
  );

  const describeOutput = readerContract[readerMethods.describe].output.parse({
    eventTypes: sources.map(({ type }) => describeSource(type)),
  });
  const readOutput = readerContract[readerMethods.read].output;
  bb.rpc.register(
    readerContract,
    {
      [readerMethods.describe]({ projectId }, { experimental_caller }) {
        if (!callerGrants.get(projectId, callerPluginId(experimental_caller)))
          refuse("forbidden", "project_grant_required");
        return describeOutput;
      },
      [readerMethods.subscriptions]({ projectId }, { experimental_caller }) {
        const pluginId = callerPluginId(experimental_caller);
        return {
          // A grant whose trigger is gone can never be read again. Omit it.
          subscriptions: callerGrants.all(projectId, pluginId).flatMap((grant) => {
            const trigger = grantedTrigger(ledger, grant);
            if (!trigger) return [];
            const { subscriptionId, triggerId, revision, state } = subscriptionView(ledger, trigger, grant);
            return {
              subscriptionId,
              triggerId,
              type: trigger.type,
              revision,
              state,
              initialCursor: initialCursor(grant),
            };
          }),
        };
      },
      [readerMethods.read]({ subscriptionId, cursor, limit = maxPageItems }, { experimental_caller }) {
        const grant = findGrant.get(subscriptionId, callerPluginId(experimental_caller));
        if (!grant) refuse("forbidden", "subscription_forbidden");
        const trigger = grantedTrigger(ledger, grant) ?? refuse("not_found", "trigger_not_found");
        if (grantState(ledger, trigger, grant.revision) !== "active") refuse("conflict", "subscription_suspended");
        const after = cursorPosition(grant, cursor);

        // Ask the ledger for a smaller page when necessary so its next
        // position never advances past a firing that was omitted for size.
        for (let count = limit; count >= 1; count = Math.floor(count / 2)) {
          const { items, next, hasMore } = pageLedger(ledger, grant, after, count);
          const nextCursor = next === after ? cursor : cursorFor(grant.cursorKey, next);
          const page = readOutput.parse({ firings: items, nextCursor, hasMore });
          if (Buffer.byteLength(JSON.stringify({ ok: true, result: page })) <= maxPageBytes) {
            recordRead.run(new Date().toISOString(), subscriptionId);
            return page;
          }
        }
        throw new Error("A firing exceeds the subscription page byte limit");
      },
    },
    { experimental_discoverable: true },
  );

  const confirm = db.transaction((trigger: Trigger, pluginId: string) => {
    const existing = findExactGrant.get(trigger.projectId, trigger.id, trigger.revision, pluginId);
    if (existing) return subscriptionView(ledger, trigger, existing);
    const grant: GrantRow = {
      subscriptionId: subscriptionId(),
      projectId: trigger.projectId,
      triggerId: trigger.id,
      pluginId,
      revision: trigger.revision,
      startAfter: ledger.tail(),
      cursorKey: randomBytes(32).toString("base64url"),
      lastReadAt: null,
    };
    insert.run(grant);
    return subscriptionView(ledger, trigger, grant);
  });

  return {
    preview(trigger, pluginId) {
      idSchema.parse(pluginId);
      const existing = findExactGrant.get(trigger.projectId, trigger.id, trigger.revision, pluginId);
      return {
        projectId: trigger.projectId,
        triggerId: trigger.id,
        revision: trigger.revision,
        pluginId,
        fields: ["id", "triggerId", "revision", ...eventFields(trigger.type).map((field) => "event." + field)],
        startingPosition: existing ? "existing" : "tail",
      };
    },
    confirm: (trigger, pluginId) => confirm.immediate(trigger, pluginId),
    revoke(project, subscriptionId, triggerId) {
      if (!revoke.run(project, subscriptionId, triggerId ?? null, triggerId ?? null).changes) {
        throw new TriggerError("subscription_not_found");
      }
    },
    subscriptions: (trigger) =>
      triggerGrants.all(trigger.projectId, trigger.id).map((grant) => subscriptionView(ledger, trigger, grant)),
    activeCounts(triggers) {
      const current = triggers
        .filter(({ enabled }) => enabled)
        .map(({ id, projectId, revision }) => ({ id, projectId, revision }));
      if (ledger.paused() || !current.length) return new Map<string, number>();
      return new Map(readerCounts.all(JSON.stringify(current)).map(({ id, count }) => [id, count]));
    },
    hasSubscriptions: (project, triggerId) => triggerGrants.all(project, triggerId).length > 0,
  };
}
