import { Webhook } from "standardwebhooks";
import { testBody, testHeaders } from "../examples/test-webhook";
import { gateway } from "../examples/webhook-gateway";
import { createWebhookStore } from "../src/webhooks/store";
import { once } from "node:events";
import { createServer, request, type RequestListener } from "node:http";
import { buffer } from "node:stream/consumers";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished } from "vite-plus/test";
import { createLedger } from "../src/ledger";
import { registerWebhooks } from "../src/webhooks/ingress";
import { signHmac, signGithub } from "./webhook-fixture";

// Two ephemeral loopback listeners. The upstream is a disposable SDK host, never the user's BB.
const host = "127.0.0.1";
const prefix = "/api/v1/plugins/foundry/http";
const github = "/hooks/00000000-0000-4000-8000-000000000000";
const sentry = "/hooks/00000000-0000-4000-8000-000000000001";

async function listen(handler: RequestListener) {
  const server = createServer(handler);
  server.listen(0, host);
  await once(server, "listening");
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string" || address.address !== host) throw new Error("Expected loopback");
  return address.port;
}

async function fixture() {
  const { bb, harness } = createFakePluginHost({ pluginId: "foundry" });
  onTestFinished(() => harness.lifecycle.dispose());
  const ledger = createLedger(bb.storage.database());
  const store = createWebhookStore(
    bb,
    ledger,
    () => {},
    () => {},
  );
  registerWebhooks(bb, store, ledger);
  const received: { path: string; bytes: Buffer; hasCredentials: boolean }[] = [];
  const upstream = await listen((incoming, outgoing) => {
    const path = incoming.url ?? "";
    void buffer(incoming)
      .then(async (bytes) => {
        const headers = new Headers();
        for (const [key, value] of Object.entries(incoming.headers)) {
          if (typeof value === "string") headers.set(key, value);
        }
        received.push({ path, bytes, hasCredentials: headers.has("authorization") || headers.has("cookie") });
        const result = await harness.behavior.fetchHttp(incoming.method ?? "", path.slice(prefix.length), {
          body: new Uint8Array(bytes),
          headers,
        });
        outgoing.writeHead(result.status).end();
      })
      .catch(() => outgoing.writeHead(500).end());
  });
  const port = await listen(gateway(upstream));
  function send(path: string, method = "POST", body = Buffer.alloc(0), headers: Record<string, string> = {}) {
    return new Promise<number | undefined>((resolve, reject) => {
      const req = request({ host, port, method, path, headers }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      req.on("error", reject);
      if (body.length) req.write(body.subarray(0, 7));
      req.end(body.subarray(7));
    });
  }
  return { send, received, ledger, store };
}

it("stops unrelated BB routes, alternate paths, queries and wrong methods before forwarding", async () => {
  const { send, received } = await fixture();
  for (const path of [
    "/",
    "/settings/plugins/foundry",
    "/api/v1/projects",
    "/api/v1/plugins/foundry/rpc/manage.pause",
    "/api/v1/plugins/other/http/github",
    prefix,
    github + "/",
    github + "/more",
    sentry + "?test=1",
    github + "?",
    prefix + "//sentry",
    prefix + "/%67ithub",
    prefix + "/other/../sentry",
  ]) {
    expect(await send(path), path).toBe(404);
  }
  for (const method of ["GET", "PUT", "DELETE", "OPTIONS"]) expect(await send(github, method)).toBe(404);
  expect(received).toEqual([]);
});

it.each([github, sentry])("preserves exact signed bytes at %s and rejects an altered body", async (example) => {
  const { send, received, ledger, store } = await fixture();
  const installationId = "00000000-0000-4000-8000-000000000001";
  const project = "proj_gateway";
  const secret = example === github ? "github-fixture-secret" : "sentry-fixture-secret";
  const { id } = store.enable({
    ...store.save({
      secret,
      settings: {
        label: "Test",
        provider: example === github ? "github" : "sentry",
        scopes: [
          example === github
            ? { type: "github.issue", projectId: project, config: { repositoryId: "14" } }
            : { type: "sentry.issue", projectId: project, config: { installationId, sentryProjectId: "14" } },
        ],
      },
    }),
    enabled: true,
  });
  const path = "/hooks/" + id;
  const draft = ledger.create(
    project,
    "issues",
    example === github
      ? { type: "github.issue", config: { repositoryId: "14", action: "opened" } }
      : { type: "sentry.issue", config: { installationId, sentryProjectId: "14", action: "created" } },
    { idempotent: false, webhookId: id },
  ).trigger;
  ledger.enable(project, draft.id, draft.revision, true);
  const payload =
    example === github
      ? { action: "opened", repository: { id: 14 }, issue: { id: 81, number: 7, user: { id: 9 } } }
      : {
          action: "created",
          installation: { uuid: installationId },
          data: { issue: { id: "81", project: { id: "14" } } },
        };
  const bytes = Buffer.from(JSON.stringify({ ...payload, ignored: "Résumé 🐞" }, null, 2) + "\r\n");
  const signature = signHmac(secret, bytes);
  const headers = {
    "content-type": "application/json",
    "x-foundry-webhook": "forged",
    authorization: "fixture",
    cookie: "fixture=1",
    ...(example === github
      ? { "x-github-event": "issues", "x-hub-signature-256": "sha256=" + signature }
      : { "sentry-hook-resource": "issue", "sentry-hook-signature": signature }),
  };
  expect(await send(path, "POST", bytes, headers)).toBe(204);
  expect(received).toEqual([{ path: prefix + "/webhook", bytes, hasCredentials: false }]);
  expect(await send(path, "POST", bytes, headers)).toBe(204);
  expect(
    await send(path, "POST", Buffer.from(testBody), testHeaders(example === github ? "github" : "sentry", secret)),
  ).toBe(204);
  expect(store.list()[0]?.recent[0]?.outcome).toBe("test");
  expect(await send(path, "POST", bytes.subarray(0, -2), headers)).toBe(401);
  const { items } = ledger.activity(project, draft.id, "decisions", 10);
  expect(items).toHaveLength(1);
  const [decision] = items;
  if (!decision?.firingId) throw new Error("Expected one firing");
  expect(ledger.inspect(project, draft.id, decision.eventId)).toMatchObject({
    event: { type: draft.type, subject: "81" },
    duplicateCount: 1,
  });
});

it("drops oversized bodies at the gateway without contacting the BB host", async () => {
  const { send, received } = await fixture();
  expect(await send(github, "POST", Buffer.alloc(256 * 1024 + 1))).toBe(413);
  expect(received).toHaveLength(0);
});

it.each(["bearer", "hmac"] as const)(
  "authenticates custom %s at the gateway and rejects forged internal credentials",
  async (auth) => {
    const { send, received, ledger, store } = await fixture();
    const secret = "fixture-token-123456";
    const projectId = "proj_gateway";
    const config = { eventName: "build" };
    const { id } = store.enable({
      ...store.save({
        secret,
        settings: {
          label: "Build",
          provider: "custom",
          custom: { auth, deliveryId: "id", eventName: "type" },
          scopes: [{ type: "custom.webhook", projectId, config }],
        },
      }),
      enabled: true,
    });
    const draft = ledger.create(
      projectId,
      "build",
      { type: "custom.webhook", config },
      { idempotent: false, webhookId: id },
    ).trigger;
    ledger.enable(projectId, draft.id, draft.revision, true);
    const path = "/hooks/" + id;
    expect(await send(path, "POST", Buffer.from(testBody), testHeaders(auth, secret))).toBe(204);
    expect(store.list()[0]?.recent[0]?.outcome).toBe("test");
    const payload = Buffer.from(JSON.stringify({ type: "build", id: "build_1" }));
    const headers = { "content-type": "application/json", "x-foundry-bearer": secret };
    expect(await send(path, "POST", payload, headers)).toBe(401);
    const signed =
      auth === "bearer"
        ? { ...headers, authorization: "Bearer " + secret }
        : {
            ...headers,
            "x-webhook-signature-256": "sha256=" + signHmac(secret, payload),
          };
    expect(await send(path, "POST", payload, signed)).toBe(204);
    expect(await send(path, "POST", payload, signed)).toBe(204);
    expect(received.every((entry) => !entry.hasCredentials)).toBe(true);
    expect(ledger.activity(projectId, draft.id, "decisions", 10).items).toHaveLength(1);
    if (auth === "bearer")
      expect(() =>
        store.check({ projectId, type: draft.type, config, webhookId: id }, { active: true, automatic: true }),
      ).toThrow();
    else expect(await send(path, "POST", Buffer.concat([payload, Buffer.from(" ")]), signed)).toBe(401);
  },
);

it("accepts reference Standard Webhooks signatures through the gateway and records concurrent retries once", async () => {
  const { send, ledger, store } = await fixture();
  const secret = "whsec_" + Buffer.from("test-standard-webhooks-secret").toString("base64");
  const projectId = "proj_gateway";
  const config = { eventName: "build" };
  const { id } = store.enable({
    ...store.save({
      secret,
      settings: {
        label: "Build",
        provider: "custom",
        custom: { auth: "standard", eventName: "type" },
        scopes: [{ projectId, type: "custom.webhook", config }],
      },
    }),
    enabled: true,
  });
  const draft = ledger.create(
    projectId,
    "build",
    { type: "custom.webhook", config },
    { idempotent: false, webhookId: id },
  ).trigger;
  ledger.enable(projectId, draft.id, 1, true);
  const path = "/hooks/" + id;
  const test = Buffer.from(testBody);
  expect(await send(path, "POST", test, { "content-type": "application/json" })).toBe(401);
  expect(await send(path, "POST", test, testHeaders("standard", secret))).toBe(204);
  expect(store.list()[0]?.recent).toMatchObject([{ outcome: "test", matches: 0 }]);
  expect(ledger.activity(projectId, draft.id, "decisions", 10).items).toEqual([]);
  const bytes = Buffer.from('{"type":"build","ignored":"🌐"}\r\n');
  const now = new Date();
  const headers = {
    "content-type": "application/json",
    "webhook-id": "msg_123",
    "webhook-timestamp": String(Math.floor(now.getTime() / 1000)),
    "webhook-signature": new Webhook(secret).sign("msg_123", now, bytes.toString()),
  };
  const statuses = await Promise.all(Array.from({ length: 4 }, () => send(path, "POST", bytes, headers)));
  expect(statuses).toEqual([204, 204, 204, 204]);
  expect(ledger.activity(projectId, draft.id, "decisions", 10).items).toHaveLength(1);
  expect(store.list()[0]?.recent.filter((d) => d.outcome === "duplicate")).toHaveLength(3);
});

it("isolates Issues and Pull requests on one signed GitHub endpoint across scope edits", async () => {
  const { send, ledger, store } = await fixture();
  const secret = "github-mixed-fixture";
  const projectId = "proj_gateway";
  const config = { repositoryId: "91" };
  const issues = { type: "github.issue", config, projectId } as const;
  const pulls = { type: "github.pull_request", config, projectId } as const;
  const settings = { label: "Repo", provider: "github" as const, scopes: [issues] };
  const active = store.enable({ ...store.save({ settings, secret }), enabled: true });
  const { id } = active;
  const path = "/hooks/" + id;
  const options = { idempotent: false, webhookId: id };
  const issue = ledger.create(
    projectId,
    "issue",
    { type: issues.type, config: { ...config, action: "opened" } },
    options,
  ).trigger;
  ledger.enable(projectId, issue.id, 1, true);
  const subject = { id: 71, number: 19, user: { id: 55 }, title: "PRIVATE_TITLE", body: "PRIVATE_BODY" };
  const repository = { id: 91 };
  const opened = { repository, action: "opened", pull_request: subject };
  const post = (payload: object, event = "pull_request") => {
    const body = Buffer.from(JSON.stringify(payload));
    return send(path, "POST", body, {
      "content-type": "application/json",
      "x-github-event": event,
      "x-hub-signature-256": signGithub(secret, body),
    });
  };
  expect(await post(opened)).toBe(204);
  expect(store.list()[0]?.recent[0]?.outcome).toBe("rejected");
  expect(() => store.check({ projectId, type: pulls.type, config, webhookId: id }, { active: true })).toThrow();
  const target = store.save({ target: active, settings: { ...settings, scopes: [issues, pulls] } });
  const pull = ledger.create(
    projectId,
    "pull",
    { type: pulls.type, config: { ...config, action: "opened", authorId: "55" } },
    options,
  ).trigger;
  ledger.enable(projectId, pull.id, 1, true);
  expect(await post(opened)).toBe(204);
  expect(await post(opened)).toBe(204);
  expect(await post({ repository, action: "opened", issue: subject }, "issues")).toBe(204);
  const decisions = (triggerId: string) => ledger.activity(projectId, triggerId, "decisions", 10).items;
  expect(decisions(issue.id)).toHaveLength(1);
  expect(decisions(pull.id)).toHaveLength(1);
  const decision = decisions(pull.id)[0];
  if (!decision?.firingId) throw new Error("Expected pull request match");
  const evidence = ledger.inspect(projectId, pull.id, decision.eventId);
  expect(evidence).toMatchObject({
    duplicateCount: 1,
    event: {
      type: pulls.type,
      subject: "71",
      data: { repositoryId: "91", action: "opened", authorId: "55", pullRequestNumber: 19 },
    },
  });
  expect(JSON.stringify(evidence)).not.toContain("PRIVATE");
  store.save({ target, settings });
  expect(store.list()[0]?.triggers.find((t) => t.id === pull.id)?.enabled).toBe(false);
  expect(store.list()[0]?.triggers.find((t) => t.id === issue.id)?.enabled).toBe(true);
});
