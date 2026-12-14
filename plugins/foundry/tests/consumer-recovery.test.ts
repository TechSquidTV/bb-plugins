import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { startHost } from "./host";
import { projectId } from "./fixtures";

// Evaluation fixture only. This consumer has no Tasks or Workflows write capability.
it("holds an uncertain effect across reload and reconciles one receipt without repeating the attempt", async () => {
  const source = startHost();
  const pluginId = "fixture-recovery";
  const reader = source.consumer(pluginId);
  await source.cli("create", "new-thread", "--on", "bb.thread.created");
  await source.cli("enable", "new-thread", "--revision", "1");
  await source.cli("subscribe", "new-thread", "--plugin", pluginId, "--revision", "1", "--confirm");
  const [grant] = (await reader.subscriptions({ projectId })).subscriptions;
  if (!grant || grant.state !== "active") throw new Error("Missing reader grant");
  const { subscriptionId, initialCursor, triggerId, revision } = grant;
  await source.emit("thr_one");
  await source.emit("thr_two");

  let consumer = createFakePluginHost({ pluginId });
  onTestFinished(() => consumer.harness.lifecycle.dispose());
  const storage = () => consumer.bb.storage.database();
  storage().exec(`
    CREATE TABLE attempts (operation TEXT PRIMARY KEY, receipt TEXT UNIQUE);
    CREATE TABLE checkpoints (subscription TEXT PRIMARY KEY, cursor TEXT NOT NULL);
  `);
  const checkpoint = () =>
    storage()
      .prepare<[string], { cursor: string }>("SELECT cursor FROM checkpoints WHERE subscription = ?")
      .get(subscriptionId)?.cursor ?? initialCursor;

  // Reserve before crossing the provider boundary. A missing receipt means uncertain.
  const send = vi.fn((operation: string) => {
    accepted.push({ operation, id: "remote-" + (accepted.length + 1) });
    throw new Error("reply lost");
  });
  const accepted: { operation: string; id: string }[] = [];
  async function acceptOne() {
    const { firings, nextCursor } = await reader.read({ subscriptionId, cursor: checkpoint(), limit: 1 });
    const [firing] = firings;
    if (!firing) return;
    if (firing.event.projectId !== projectId || firing.triggerId !== triggerId || firing.revision !== revision) {
      throw new Error("binding changed");
    }
    const key = JSON.stringify([projectId, subscriptionId, triggerId, revision, firing.id, "fixture-target", "create"]);
    const reserved = storage()
      .prepare<[string]>("INSERT INTO attempts (operation) VALUES (?) ON CONFLICT (operation) DO NOTHING")
      .run(key);
    if (reserved.changes) send(key);
    return { key, nextCursor };
  }

  await expect(acceptOne()).rejects.toThrow("reply lost");
  await source.reload();
  consumer = await consumer.harness.lifecycle.reload(() => {});
  expect(checkpoint()).toBe(initialCursor);
  const pending = await acceptOne();
  if (!pending) throw new Error("Expected redelivery");
  expect(send).toHaveBeenCalledOnce();

  // Simulate explicit review against authoritative evidence, never a timed retry.
  const reconcile = storage().transaction((evidence: typeof accepted) => {
    const matches = evidence.filter(({ operation }) => operation === pending.key);
    const [match] = matches;
    if (matches.length !== 1 || !match) return false;
    const recorded = storage()
      .prepare<[string, string]>("UPDATE attempts SET receipt = ? WHERE operation = ? AND receipt IS NULL")
      .run(match.id, pending.key);
    if (!recorded.changes) return false;
    storage()
      .prepare<[string, string]>(
        "INSERT INTO checkpoints VALUES (?, ?) ON CONFLICT (subscription) DO UPDATE SET cursor = excluded.cursor",
      )
      .run(subscriptionId, pending.nextCursor);
    return true;
  });

  expect(reconcile([])).toBe(false);
  expect(reconcile([{ operation: "foreign", id: "wrong" }])).toBe(false);
  expect(reconcile([...accepted, { operation: pending.key, id: "ambiguous" }])).toBe(false);
  expect(checkpoint()).toBe(initialCursor);
  expect(reconcile(accepted)).toBe(true);
  expect(reconcile(accepted)).toBe(false);
  expect(checkpoint()).toBe(pending.nextCursor);
  await expect(acceptOne()).rejects.toThrow("reply lost");
  expect(send).toHaveBeenCalledTimes(2);
  expect(accepted[0]?.operation).not.toBe(accepted[1]?.operation);
  await source.cli("unsubscribe", subscriptionId);
  await expect(acceptOne()).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
  expect(source.harness.inspection.sdk.callsTo("threads.spawn")).toEqual([]);
});
