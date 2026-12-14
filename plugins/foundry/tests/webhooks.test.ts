import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { managementContract } from "../src/management-contract";
import { startHost, eventList } from "./host";
import { connect, githubScope, receiverFixture, signGithub } from "./webhook-fixture";
import { projectId, recipient } from "./fixtures";

const secret = "private-webhook-fixture";
const scope = githubScope("91");
const body = JSON.stringify({
  action: "opened",
  repository: { id: 91 },
  issue: { id: 71, number: 9, user: { id: 77 }, body: "PRIVATE_ISSUE" },
});
function headers(id: string, key = secret, bytes = body) {
  return {
    "content-type": "application/json",
    "x-github-event": "issues",
    "x-foundry-webhook": id,
    "x-hub-signature-256": signGithub(key, bytes),
  };
}
function setup() {
  const host = startHost();
  const call = (method: string, input: object) => host.harness.behavior.callRpc(method, input);
  const list = async () => managementContract["webhooks.list"].output.parse(await call("webhooks.list", {}));
  const send = (id: string, key = secret) =>
    host.harness.behavior.fetchHttp("POST", "/webhook", { body, headers: headers(id, key) });
  const create = (name: string, id: string) =>
    host.json(
      "create",
      name,
      "--on",
      "github.issue",
      "--where",
      "repositoryId=91",
      "--where",
      "action=opened",
      "--webhook",
      id,
    );
  const activate = async (name: string, id: string) => {
    await create(name, id);
    await host.json("enable", name, "--revision", "1");
  };
  return { host, call, list, send, create, activate };
}

it("isolates two endpoints sharing a repository, history, rebinds and reader grants", async () => {
  const { host, activate, send, call, list } = setup();
  const first = await connect(host, scope, secret);
  const second = await connect(host, scope, secret + "-second");
  await activate("alpha", first);
  await activate("beta", second);
  await host.json("subscribe", "alpha", "--revision", "1", "--plugin", recipient, "--confirm");
  const reader = host.consumer(recipient);
  const [grant] = (await reader.subscriptions({ projectId })).subscriptions;
  if (!grant) throw new Error("Missing grant");
  expect((await send(second)).status).toBe(401);
  expect((await send(first)).status).toBe(204);
  const { firings } = await reader.read({ subscriptionId: grant.subscriptionId, cursor: grant.initialCursor });
  const eventId = firings[0]?.event.id;
  expect(eventId).toBeTruthy();
  expect(JSON.stringify(firings)).not.toContain(first);
  expect(await host.json("events", "beta")).toMatchObject({ items: [] });
  await expect(host.json("test", "beta", "--event", String(eventId))).rejects.toThrow("event_not_found");
  expect((await send(second, secret + "-second")).status).toBe(204);
  const beta = eventList.parse(await host.json("events", "beta"));
  expect(beta.items).toHaveLength(1);
  expect(beta.items[0]?.id).not.toBe(eventId);
  await host.json("edit", "alpha", "--revision", "1", "--webhook", second);
  await host.reload();
  await expect(reader.read({ subscriptionId: grant.subscriptionId, cursor: grant.initialCursor })).rejects.toThrow();
  expect(await host.json("show", "alpha")).toMatchObject({
    trigger: { revision: 2, enabled: false, webhookId: second },
  });
  expect(JSON.stringify(await list())).not.toMatch(/private-webhook-fixture|PRIVATE_ISSUE|credential|sha256=/);
  await expect(call("webhooks.remove", { id: second, generation: 2 })).rejects.toMatchObject({
    message: "webhook_in_use",
  });
});

it("rejects invalid bindings and stale operations and requires reactivation after scope loss", async () => {
  const { host, call, send, activate, create, list } = setup();
  const id = await connect(host, scope, secret);
  const settings = { provider: "github", label: "New", scopes: [githubScope("33")] };
  await expect(call("webhooks.save", { settings, secret })).rejects.toMatchObject({ message: "credential_reused" });
  await expect(call("webhooks.save", { settings: { ...settings, provider: "sentry" }, secret })).rejects.toMatchObject({
    code: "invalid_input",
  });
  await expect(
    call("webhooks.save", { settings: { ...settings, scopes: [{ ...scope, projectId: "missing" }] }, secret }),
  ).rejects.toMatchObject({ message: "project_not_found" });
  await expect(
    call("manage.create", {
      name: "wrong",
      projectId: "proj_other",
      webhookId: id,
      type: scope.type,
      config: { ...scope.config, action: "opened" },
    }),
  ).rejects.toMatchObject({ message: "webhook_required" });
  await expect(create("missing", crypto.randomUUID())).rejects.toThrow("webhook_required");
  await activate("watch", id);
  const next = await call("webhooks.save", { target: { id, generation: 2 }, settings });
  expect(next).toEqual({ id, generation: 3 });
  expect(await host.json("show", "watch")).toMatchObject({ trigger: { enabled: false } });
  await expect(call("webhooks.enable", { id, generation: 2, enabled: false })).rejects.toMatchObject({
    message: "revision_conflict",
  });
  await expect(host.json("enable", "watch", "--revision", "1")).rejects.toThrow("webhook_required");
  await send(id);
  expect((await list())[0]?.recent).toMatchObject([{ outcome: "rejected", matches: 0 }]);
  expect(await host.json("events", "watch")).toMatchObject({ items: [] });
  await call("webhooks.save", { target: next, settings: { ...settings, scopes: [scope] } });
  expect(await host.json("show", "watch")).toMatchObject({ trigger: { enabled: false } });
  await call("webhooks.enable", { id, generation: 4, enabled: false });
  expect((await send(id)).status).toBe(404);
  await expect(call("webhooks.remove", { id, generation: 5 })).rejects.toMatchObject({ message: "webhook_in_use" });
  await host.json("discard", "watch", "--revision", "1");
  await call("webhooks.remove", { id, generation: 5 });
  expect(await list()).toEqual([]);
});

it("disallows plugin calls to all webhook controls and never returns a secret", async () => {
  const { host } = setup();
  const id = crypto.randomUUID();
  for (const [method, input] of Object.entries({
    "webhooks.list": {},
    "webhooks.save": { settings: { label: "test", provider: "github", scopes: [scope] }, secret },
    "webhooks.enable": { id, generation: 1, enabled: true },
    "webhooks.remove": { id, generation: 1 },
  })) {
    await expect(
      host.harness.behavior.callRpc(method, input, { experimental_caller: { kind: "plugin", pluginId: recipient } }),
    ).rejects.toMatchObject({ code: "forbidden" });
  }
  expect(JSON.stringify(host.harness.logEntries)).not.toContain(secret);
});

function local() {
  const { bb, harness } = createFakePluginHost({ pluginId: "foundry" });
  onTestFinished(() => harness.lifecycle.dispose());
  const capture = vi.fn();
  const fixture = receiverFixture(bb, [scope], secret, capture);
  const post = (key = secret) =>
    harness.behavior.fetchHttp("POST", "/webhook", { body, headers: headers(fixture.id, key) });
  return { ...fixture, bb, harness, capture, post };
}

it("does not accept a request across rotation or with missing credentials", async () => {
  const { bb, harness, id, rotate, store, capture, post } = local();
  const dir = join(bb.storage.experimental_directory(), "webhook-credentials");
  const path = () => join(dir, readdirSync(dir)[0] ?? "");
  expect(statSync(path()).mode & 0o777).toBe(0o600);
  expect(bb.storage.database().serialize().includes(Buffer.from(secret))).toBe(false);
  let finish = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      finish = () => {
        c.enqueue(Buffer.from(body));
        c.close();
      };
    },
  });
  const request = { body: stream, headers: headers(id), duplex: "half" };
  const delivery = harness.behavior.fetchHttp("POST", "/webhook", request);
  await new Promise((resolve) => setImmediate(resolve));
  rotate(secret + "-new");
  finish();
  expect((await delivery).status).toBe(401);
  expect(readdirSync(dir)).toHaveLength(1);
  const file = path();
  const backup = readFileSync(file);
  unlinkSync(file);
  expect((await post(secret + "-new")).status).toBe(503);
  expect(store.list()[0]?.health.configured).toBe(false);
  expect(capture).not.toHaveBeenCalled();
  writeFileSync(file, backup, { mode: 0o600, flag: "wx" });
  expect((await post()).status).toBe(401);
  expect((await post(secret + "-new")).status).toBe(204);
  expect(capture).toHaveBeenCalledOnce();
});

it("limits concurrent streams, releases capacity, caps history and resets rate buckets", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { harness, id, post, store } = local();
  const pending = Array.from({ length: 4 }, () => {
    let finish = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        finish = () => {
          c.enqueue(Buffer.from(body));
          c.close();
        };
      },
    });
    const request = { body: stream, headers: headers(id), duplex: "half" };
    return { delivery: harness.behavior.fetchHttp("POST", "/webhook", request), finish };
  });
  expect((await post()).status).toBe(429);
  for (const item of pending) {
    item.finish();
    expect((await item.delivery).status).toBe(204);
  }
  for (let i = 4; i < 120; i++) expect((await post()).status).toBe(204);
  expect((await post()).status).toBe(429);
  expect(store.list()[0]?.recent).toHaveLength(20);
  expect(store.list()[0]?.refused).toBe(2);
  vi.setSystemTime(Date.now() + 8 * 86400000);
  expect(store.list()[0]?.recent).toEqual([]);
  expect((await post()).status).toBe(204);
});

it("uses only a configured HTTPS origin for public URLs", async () => {
  const { host, list } = setup();
  const id = await connect(host, scope, secret);
  for (const origin of [
    "http://hooks.test",
    "https://secret@hooks.test",
    "https://hooks.test/api",
    "https://hooks.test/?token=no",
  ]) {
    await host.harness.behavior.setSettings({ webhookOrigin: origin });
    expect((await list())[0]?.url).toBeUndefined();
  }
  await host.harness.behavior.setSettings({ webhookOrigin: "https://hooks.test:8443" });
  expect((await list())[0]?.url).toBe("https://hooks.test:8443/hooks/" + id);
});

it("retains the original credential if rotating the database reference fails", async () => {
  const { bb, post, rotate } = local();
  const db = bb.storage.database();
  db.exec(
    "CREATE TRIGGER interrupt_rotation BEFORE UPDATE ON trigger_webhooks BEGIN SELECT RAISE(ABORT,'test interruption'); END",
  );
  expect(() => rotate("NEW_PRIVATE_SECRET")).toThrow("test interruption");
  expect(readdirSync(join(bb.storage.experimental_directory(), "webhook-credentials"))).toHaveLength(1);
  expect((await post()).status).toBe(204);
  expect((await post("NEW_PRIVATE_SECRET")).status).toBe(401);
});

it("fans out only to allowed project/resource pairs and disables only the affected bindings on access removal", async () => {
  const { host, call, send } = setup();
  const scopes = [scope, { ...scope, projectId: "proj_other" }];
  const settings = { provider: "github", label: "Team", scopes };
  const { id } = managementContract["webhooks.save"].output.parse(await call("webhooks.save", { settings, secret }));
  await call("webhooks.enable", { id, generation: 1, enabled: true });
  for (const pair of scopes) {
    await host.json(
      "create",
      "triage",
      "--project",
      pair.projectId,
      "--webhook",
      id,
      "--on",
      "github.issue",
      "--where",
      "repositoryId=91",
      "--where",
      "action=opened",
    );
    await host.json("enable", "triage", "--project", pair.projectId, "--revision", "1");
  }
  await send(id);
  for (const pair of scopes)
    expect(await host.json("events", "triage", "--project", pair.projectId)).toMatchObject({
      items: [{ subject: "71" }],
    });
  await call("webhooks.save", { target: { id, generation: 2 }, settings: { ...settings, scopes: [scope] } });
  expect(await host.json("show", "triage")).toMatchObject({ trigger: { enabled: true } });
  expect(await host.json("show", "triage", "--project", "proj_other")).toMatchObject({ trigger: { enabled: false } });
});

it.each(["timeout", "edit", "disable", "reload"] as const)("ends signed rotation overlap on %s", async (end) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { host, call, list, send } = setup();
  const id = await connect(host, scope, secret);
  const settings = { label: "Test", provider: "github", scopes: [scope] };
  const target = { id, generation: 2 };
  const replacement = secret + "-new";
  const rotate = { target, settings, secret: replacement, overlap: true };
  await expect(
    call("webhooks.save", { ...rotate, settings: { ...settings, scopes: [githubScope("33")] } }),
  ).rejects.toMatchObject({ message: "invalid_config" });
  const next = await call("webhooks.save", rotate);
  expect((await send(id)).status).toBe(204);
  expect((await list())[0]).toMatchObject({
    overlapUntil: new Date(Date.now() + 600_000).toISOString(),
    recent: [{ previousKey: true }],
    health: { lastVerifiedAt: null },
  });
  await expect(call("webhooks.save", { settings, secret })).rejects.toMatchObject({ message: "credential_reused" });
  expect((await send(id, replacement)).status).toBe(204);
  if (end === "timeout") vi.setSystemTime(Date.now() + 600000);
  if (end === "edit") await call("webhooks.save", { settings, target: next });
  if (end === "reload") await host.reload();
  if (end === "disable") {
    await call("webhooks.enable", { id, generation: 3, enabled: false });
    await call("webhooks.enable", { id, generation: 4, enabled: true });
  }
  expect((await list())[0]?.overlapUntil).toBeUndefined();
  expect((await send(id)).status).toBe(401);
  expect((await send(id, replacement)).status).toBe(204);
});

it("shares saved GitHub repositories and suggestions without sharing event permissions", async () => {
  const { host, call, create } = setup();
  const pulls = { projectId, type: "github.pull_request" as const, config: { repositoryId: "91" } };
  const id = await connect(host, pulls, secret);
  await expect(create("issues", id)).rejects.toThrow("webhook_required");
  await host.json(
    "create",
    "review",
    "--on",
    pulls.type,
    "--where",
    "repositoryId=91",
    "--where",
    "action=merged",
    "--webhook",
    id,
  );
  expect(await host.json("test", "review", "--sample")).toMatchObject({
    outputs: { action: "merged", pullRequest: { repository: { id: "91" } } },
  });
  const query = { projectId, type: "github.issue" };
  expect(await call("resources.list", query)).toEqual({ items: [{ label: "review", config: pulls.config }] });
  await call("resources.save", { ...query, label: "demo/api", config: pulls.config });
  expect(await call("resources.list", { ...query, type: pulls.type })).toMatchObject({
    items: [{ label: "demo/api", config: pulls.config }],
  });
});
