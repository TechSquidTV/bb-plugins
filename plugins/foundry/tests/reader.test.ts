import { type BbPluginApi } from "@get-bb/plugin-sdk";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { readerFixture } from "./host";
import { type createFoundryClient, CursorExpiredError } from "../src/client";
import { maxPageBytes, readerMethods } from "../src/contract";
import { TriggerError } from "../src/core/errors";
import type { Firing, Trigger } from "../src/core/model";
import { sources } from "../src/core/sources";
import { describeSource } from "../src/core/variables";
import { RetentionGap, type Ledger } from "../src/ports";
import { createLedger } from "../src/ledger";
import { registerReader } from "../src/reader";
import { projectId } from "./fixtures";

const foreignProjectId = "proj_other";
const firstPlugin = "fixture-dashboard";
const secondPlugin = "fixture-audit";

function setup() {
  const trigger: Trigger = {
    id: "trg_demo",
    projectId,
    name: "new-codex",
    revision: 1,
    enabled: true,
    type: "bb.thread.created",
    config: { providerId: "codex" },
  };
  const foreign = { ...trigger, id: "trg_other", projectId: foreignProjectId };
  const firings: Firing[] = [];
  let paused = false;
  let prunedThrough = 0;
  const page = vi.fn<Ledger["page"]>((triggerId, revision, after, limit) => {
    if (after < prunedThrough) {
      throw new RetentionGap(prunedThrough, firings.length);
    }
    const matches = firings
      .map((firing, index) => ({ firing, position: index + 1 }))
      .filter(
        ({ firing, position }) => position > after && firing.triggerId === triggerId && firing.revision === revision,
      );
    const page = matches.slice(0, limit);
    const hasMore = matches.length > limit;
    return {
      items: page.map(({ firing }) => firing),
      next: page.at(-1)?.position ?? after,
      hasMore,
    };
  });
  const ledger: Parameters<typeof registerReader>[1] & Pick<Ledger, "pause"> = {
    get(project, ref) {
      const match = [trigger, foreign].find(
        (item) => item.projectId === project && (item.id === ref || item.name === ref),
      );
      if (!match) throw new TriggerError("trigger_not_found");
      return match;
    },
    paused: () => paused,
    pause: (value) => {
      paused = value;
    },
    tail: () => firings.length,
    page,
  };

  let host = createFakePluginHost({ pluginId: "foundry" });
  // The versioned schema owns the grant table. The fake ledger above serves the reads.
  createLedger(host.bb.storage.database());
  let grants = registerReader(host.bb, ledger);
  onTestFinished(() => host.harness.lifecycle.dispose());

  return {
    client: readerFixture(() => host),
    trigger,
    foreign,
    ledger,
    page,
    get harness() {
      return host.harness;
    },
    get grants() {
      return grants;
    },
    async reload() {
      host = await host.harness.lifecycle.reload((bb: BbPluginApi) => {
        grants = registerReader(bb, ledger);
      });
    },
    append: (item = trigger, long = false) => {
      const n = firings.length + 1;
      const payload = long ? "\0".repeat(250) : "";
      const firing: Firing = {
        id: `f${n}${payload}`,
        triggerId: item.id,
        revision: item.revision,
        event: {
          id: `e${n}${payload}`,
          projectId: item.projectId,
          type: "bb.thread.created",
          schemaVersion: 1,
          subject: `t${n}${payload}`,
          occurredAt: "2026-12-12T10:00:00Z",
          data: { providerId: payload || "codex", scope: "root" },
        },
      };
      firings.push(firing);
      return firing;
    },
    pruneThrough(position: number) {
      prunedThrough = position;
    },
  };
}

async function grantFor(client: ReturnType<typeof createFoundryClient>, project = projectId) {
  const { subscriptions } = await client.subscriptions({ projectId: project });
  expect(subscriptions).toHaveLength(1);
  const [grant] = subscriptions;
  if (!grant) throw new Error("Missing subscription");
  return { subscriptionId: grant.subscriptionId, cursor: grant.initialCursor };
}

it("previews grants, starts at the tail and lets independent consumers replay or checkpoint", async () => {
  const fixture = setup();
  const { trigger, grants, client, ledger } = fixture;
  const first = client(firstPlugin);
  const second = client(secondPlugin);
  fixture.append();

  const preview = grants.preview(ledger.get(projectId, trigger.name), firstPlugin);
  expect(preview).toMatchObject({
    projectId,
    pluginId: firstPlugin,
    triggerId: trigger.id,
    revision: 1,
    startingPosition: "tail",
  });
  expect("fields" in preview && preview.fields).toEqual(
    expect.arrayContaining(["id", "revision", "event.subject", "event.data.providerId"]),
  );
  await expect(first.subscriptions({ projectId })).resolves.toEqual({ subscriptions: [] });
  grants.confirm(ledger.get(projectId, trigger.name), firstPlugin);
  grants.confirm(ledger.get(projectId, trigger.name), secondPlugin);
  const a = await grantFor(first);
  const b = await grantFor(second);
  expect(a.cursor).not.toBe(b.cursor);
  expect(grants.subscriptions(trigger)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ pluginId: firstPlugin, lastReadAt: null }),
      expect.objectContaining({ pluginId: secondPlugin, lastReadAt: null }),
    ]),
  );
  expect(fixture.page).not.toHaveBeenCalled();
  await expect(first.read(a)).resolves.toMatchObject({ firings: [], hasMore: false });

  const firing = fixture.append();
  const page = await first.read(a);
  expect(page).toMatchObject({ firings: [firing], hasMore: false });
  expect(page.nextCursor).not.toBe(a.cursor);
  await fixture.reload();
  const restarted = client(firstPlugin);
  await expect(restarted.read(a)).resolves.toMatchObject({ firings: page.firings, hasMore: page.hasMore });
  await expect(restarted.read({ ...a, cursor: page.nextCursor })).resolves.toMatchObject({ firings: [] });
  await expect(second.read(b)).resolves.toMatchObject({ firings: [firing] });
  const repeated = fixture.grants.confirm(ledger.get(projectId, trigger.id), firstPlugin);
  expect(repeated).toMatchObject({ subscriptionId: a.subscriptionId });
  expect("lastReadAt" in repeated && repeated.lastReadAt).toEqual(expect.any(String));
  expect(fixture.harness.inspection.sdk.calls).toEqual([]);
  expect(fixture.harness.inspection.registrations.services).toEqual([]);
});

it("enforces caller, cursor and project isolation and revokes access immediately", async () => {
  const { trigger, foreign, grants, client, harness, ledger } = setup();
  const first = client(firstPlugin);
  const second = client(secondPlugin);
  grants.confirm(ledger.get(projectId, trigger.id), firstPlugin);
  grants.confirm(ledger.get(projectId, trigger.id), secondPlugin);
  grants.confirm(ledger.get(foreignProjectId, foreign.id), firstPlugin);
  const a = await grantFor(first);
  const b = await grantFor(second);
  const foreignInput = await grantFor(first, foreignProjectId);

  await expect(second.read(a)).rejects.toMatchObject({ code: "forbidden" });
  await expect(first.read({ ...a, cursor: b.cursor })).rejects.toMatchObject({
    code: "invalid",
    message: "invalid_cursor",
  });
  const tampered = `${a.cursor.startsWith("A") ? "B" : "A"}${a.cursor.slice(1)}`;
  await expect(first.read({ ...a, cursor: tampered })).rejects.toMatchObject({ code: "invalid" });
  await expect(first.read({ ...a, cursor: foreignInput.cursor })).rejects.toMatchObject({ code: "invalid" });
  await expect(second.subscriptions({ projectId: foreignProjectId })).resolves.toEqual({ subscriptions: [] });
  await expect(second.describe({ projectId: foreignProjectId })).rejects.toMatchObject({ code: "forbidden" });
  await expect(harness.behavior.callRpc(readerMethods.read, a)).rejects.toMatchObject({ code: "forbidden" });
  await expect(harness.behavior.callRpc(readerMethods.read, { ...a, pluginId: firstPlugin })).rejects.toMatchObject({
    code: "invalid_input",
  });

  expect(() => grants.revoke(foreignProjectId, b.subscriptionId)).toThrow("subscription_not_found");
  await expect(second.read(b)).resolves.toMatchObject({ firings: [] });
  grants.revoke(projectId, b.subscriptionId);
  await expect(second.read(b)).rejects.toMatchObject({ code: "forbidden" });
  await expect(second.subscriptions({ projectId })).resolves.toEqual({ subscriptions: [] });
  grants.confirm(ledger.get(projectId, trigger.id), secondPlugin);
  const replacement = await grantFor(second);
  expect(replacement.subscriptionId).not.toBe(b.subscriptionId);
  await expect(second.read({ ...replacement, cursor: b.cursor })).rejects.toMatchObject({ code: "invalid" });
});

it("suspends reads on pause, disable and revision change and requires a new grant for a new revision", async () => {
  const fixture = setup();
  const { trigger, grants, client, ledger } = fixture;
  const consumer = client(firstPlugin);
  grants.confirm(ledger.get(projectId, trigger.id), firstPlugin);
  const input = await grantFor(consumer);
  const firing = fixture.append();

  ledger.pause(true);
  const suspension = { code: "conflict", body: { error: { message: "subscription_suspended" } } };
  await expect(consumer.read(input)).rejects.toMatchObject(suspension);
  ledger.pause(false);
  trigger.enabled = false;
  await expect(consumer.read(input)).rejects.toMatchObject({ code: "conflict" });
  expect(fixture.page).not.toHaveBeenCalled();
  trigger.enabled = true;
  await expect(consumer.read(input)).resolves.toMatchObject({ firings: [firing] });

  trigger.revision = 2;
  await expect(consumer.read(input)).rejects.toMatchObject(suspension);
  grants.confirm(ledger.get(projectId, trigger.id), firstPlugin);
  const { subscriptions } = await consumer.subscriptions({ projectId });
  expect(subscriptions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ revision: 1, state: "suspended" }),
      expect.objectContaining({ revision: 2, state: "active" }),
    ]),
  );
  const newGrant = subscriptions.find(({ revision }) => revision === 2);
  if (!newGrant) throw new Error("Missing revision 2 grant");
  const newFiring = fixture.append();
  await expect(
    consumer.read({ subscriptionId: newGrant.subscriptionId, cursor: newGrant.initialCursor }),
  ).resolves.toMatchObject({ firings: [newFiring] });
  expect(fixture.page).toHaveBeenLastCalledWith(trigger.id, 2, 1, 100);
});

it("returns explicit recovery positions after retention loss", async () => {
  const fixture = setup();
  const { trigger, grants, client, ledger } = fixture;
  const consumer = client(firstPlugin);
  grants.confirm(ledger.get(projectId, trigger.id), firstPlugin);
  const input = await grantFor(consumer);
  fixture.append();
  fixture.append();
  const retained = fixture.append();
  fixture.pruneThrough(2);

  const error = await consumer.read(input).catch((cause: object) => cause);
  expect(error).toBeInstanceOf(CursorExpiredError);
  if (!(error instanceof CursorExpiredError)) throw new Error("Expected an expired cursor");
  expect(error.code).toBe("cursor_expired");
  expect(grants.subscriptions(trigger)).toMatchObject([{ lastReadAt: null }]);
  await expect(consumer.read({ ...input, cursor: error.recovery.oldestCursor })).resolves.toMatchObject({
    firings: [retained],
  });
  await expect(consumer.read({ ...input, cursor: error.recovery.tailCursor })).resolves.toMatchObject({ firings: [] });
});

it("bounds response bytes without skipping firings and publishes input and output schemas", async () => {
  const { trigger, grants, client, harness, append, ledger } = setup();
  const consumer = client(firstPlugin);
  grants.confirm(ledger.get(projectId, trigger.id), firstPlugin);
  await expect(consumer.describe({ projectId })).resolves.toEqual({
    eventTypes: sources.map(({ type }) => describeSource(type)),
  });
  expect(harness.inspection.registrations.experimental_publishedRpcMethods.map((method) => method.method)).toEqual(
    Object.values(readerMethods),
  );
  for (const { inputSchema, outputSchema } of harness.inspection.registrations.experimental_publishedRpcMethods) {
    expect(inputSchema).toMatchObject({ type: "object", additionalProperties: false });
    expect(outputSchema).toMatchObject({ type: "object", additionalProperties: false });
  }

  const input = await grantFor(consumer);
  const expected = Array.from({ length: 30 }, () => append(trigger, true));
  await expect(consumer.read({ ...input, limit: 101 })).rejects.toMatchObject({ code: "invalid_input" });
  const observed: Firing[] = [];
  let page = await consumer.read(input);
  expect(page.hasMore).toBe(true);
  for (;;) {
    expect(Buffer.byteLength(JSON.stringify({ ok: true, result: page }))).toBeLessThanOrEqual(maxPageBytes);
    observed.push(...page.firings);
    if (!page.hasMore) break;
    expect(page.firings.length).toBeGreaterThan(0);
    page = await consumer.read({ ...input, cursor: page.nextCursor });
  }
  expect(observed).toEqual(expected);
});

it("refuses reads and omits grants whose trigger no longer exists", async () => {
  const { trigger, grants, client, ledger } = setup();
  const consumer = client(firstPlugin);
  grants.confirm(ledger.get(projectId, trigger.id), firstPlugin);
  const input = await grantFor(consumer);
  trigger.id = "trg_removed";
  await expect(consumer.read(input)).rejects.toMatchObject({ code: "not_found", message: "trigger_not_found" });
  await expect(consumer.subscriptions({ projectId })).resolves.toEqual({ subscriptions: [] });
});
