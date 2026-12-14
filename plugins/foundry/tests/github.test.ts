import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { github } from "../src/webhooks/providers/github";
import { githubScope, signGithub, webhookReceiver } from "./webhook-fixture";

const anyTimestamp: unknown = expect.any(String);
const key = "github-fixture-only";
const issue = {
  id: 4200000001,
  number: 17,
  state: "open",
  user: { id: 55, login: "PRIVATE_AUTHOR" },
  title: "PRIVATE_TITLE 🐞",
  body: "PRIVATE_BODY",
  labels: [{ name: "bug" }, { name: "triaged" }],
};
const opened = {
  action: "opened",
  repository: { id: 91, full_name: "PRIVATE_REPO" },
  issue,
  sender: { id: 99 },
};
const labeled = { ...opened, action: "labeled", label: { name: "triaged" } };
const raw = Buffer.from(JSON.stringify(opened, null, 2) + "\r\n");

function signed(bytes: Uint8Array, signingKey = key) {
  return {
    "content-type": "application/json",
    "x-github-event": "issues",
    "x-hub-signature-256": signGithub(signingKey, bytes),
  };
}

function receiver() {
  return webhookReceiver([githubScope("91"), githubScope("9007199254740993")], key, raw, signed);
}

it("requires the current credential on the exact public POST", async () => {
  const { harness, post, capture, rotate } = receiver();
  expect(harness.registrations.httpRoutes).toContainEqual(
    expect.objectContaining({ method: "POST", path: "/webhook", auth: "none" }),
  );
  rotate("rotated-fixture-123");
  expect((await post()).status).toBe(401);
  expect((await post(raw, signed(raw, "rotated-fixture-123"))).status).toBe(204);
  expect(capture).toHaveBeenCalledOnce();
  expect(harness.logEntries).toEqual([]);
});

it("projects only opened metadata and keys the occurrence by issue and action", async () => {
  const { harness, post, capture } = receiver();
  for (const delivery of ["initial", "replay"]) {
    const response = await post(raw, {
      ...signed(raw),
      "x-github-delivery": delivery,
      "content-type": "application/json; charset=UTF-8",
    });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
  }
  const expected = {
    type: "github.issue",
    subject: "4200000001",
    occurredAt: anyTimestamp,
    key: "4200000001:opened",
    data: { action: "opened", repositoryId: "91", issueNumber: 17, authorId: "55" },
  };
  expect(capture.mock.calls).toEqual([[expected], [expected]]);
  expect(harness.logEntries).toEqual([]);
  expect(harness.inspection.sdk.calls).toEqual([]);
});

it.each(["bug", "triaged"])("records triage when %s completes the pair", async (name) => {
  const { post, capture } = receiver();
  const body = Buffer.from(
    JSON.stringify({
      ...labeled,
      label: { name },
      repository: { id: "9007199254740993" },
    }),
  );
  expect((await post(body)).status).toBe(204);
  expect(capture.mock.calls).toEqual([
    [
      {
        type: "github.issue",
        subject: "4200000001",
        occurredAt: anyTimestamp,
        key: "4200000001:triaged",
        data: { action: "triaged", repositoryId: "9007199254740993", issueNumber: 17, authorId: "55" },
      },
    ],
  ]);
});

it("acknowledges authenticated ping, unrelated events, PRs and nonqualifying label changes", async () => {
  const { post, capture } = receiver();
  const ping = Buffer.from('{"zen":"PRIVATE"}');
  expect((await post(ping, { ...signed(raw), "x-github-event": "ping" })).status).toBe(401);
  expect((await post(ping, { ...signed(ping), "x-github-event": "ping" })).status).toBe(204);
  for (const event of ["pull_request", "issue_comment", "push"]) {
    expect((await post(raw, { ...signed(raw), "x-github-event": event })).status).toBe(204);
  }
  for (const payload of [
    { ...opened, pull_request: {} },
    { ...opened, issue: { ...issue, pull_request: {} } },
    { ...labeled, action: "unlabeled" },
    { ...labeled, action: "reopened" },
    { ...labeled, action: "triaged" },
    { ...labeled, label: { name: "help wanted" } },
    { ...labeled, issue: { ...issue, state: "closed" } },
    { ...labeled, issue: { ...issue, labels: [{ name: "bug" }] } },
    { ...labeled, issue: { ...issue, labels: [{ name: "triaged" }] } },
  ]) {
    expect((await post(Buffer.from(JSON.stringify(payload)))).status).toBe(204);
  }
  expect(capture).not.toHaveBeenCalled();
});

it("requires the full SHA-256 signature over unmodified bytes before parsing", async () => {
  const { post, capture } = receiver();
  const headers = signed(raw);
  const valid = headers["x-hub-signature-256"];
  for (const value of [
    "",
    valid.slice(7),
    valid.slice(0, -1),
    valid + "00",
    valid + "," + valid,
    "sha1=" + valid.slice(7),
    "sha256=" + "g".repeat(64),
    "sha256=" + "0".repeat(64),
  ]) {
    const changed = new Headers(headers);
    if (value) changed.set("x-hub-signature-256", value);
    else changed.delete("x-hub-signature-256");
    expect((await post(raw, changed)).status).toBe(401);
  }
  expect((await post(Buffer.from(JSON.stringify(opened)), headers)).status).toBe(401);
  expect((await post(Buffer.from("{"), headers)).status).toBe(401);
  expect(capture).not.toHaveBeenCalled();
});

it("refuses queries, missing event type, encoded bodies and ambiguous content types", async () => {
  const { post, capture } = receiver();
  const headers = signed(raw);
  expect((await post(raw, headers, "/webhook?token=ignored")).status).toBe(400);
  expect((await post(raw, { ...headers, "x-github-event": "" })).status).toBe(400);
  expect((await post(raw, { ...headers, "content-encoding": "gzip" })).status).toBe(415);
  for (const type of [
    "",
    "application/x-www-form-urlencoded",
    "application/jsonp",
    "application/json; charset=utf-16",
    "application/json, text/plain",
  ]) {
    expect((await post(raw, { ...headers, "content-type": type })).status).toBe(415);
  }
  expect(capture).not.toHaveBeenCalled();
});

it("enforces the inclusive byte limit with missing, false and excessive lengths", async () => {
  const { post, capture } = receiver();
  const max = 256 * 1024;
  const full = Buffer.concat([raw, Buffer.alloc(max - raw.length, 32)]);
  expect((await post(full)).status).toBe(204);
  expect((await post(Buffer.concat([full, Buffer.from(" ")]))).status).toBe(413);
  for (const length of ["1", String(max + 1)]) {
    expect((await post(raw, { ...signed(raw), "content-length": length })).status).toBe(413);
  }
  for (const length of ["-1", "1.0", String(raw.length + 1)]) {
    expect((await post(raw, { ...signed(raw), "content-length": length })).status).toBe(400);
  }
  expect(capture).toHaveBeenCalledTimes(1);
});

it.each([413, 408])("cancels unfinished streams with status %i without trusting a signed prefix", async (status) => {
  const { harness, capture, id } = receiver();
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(raw);
      if (status === 413) controller.enqueue(Buffer.alloc(256 * 1024 - raw.length + 1, 32));
    },
    cancel,
  });
  const init = { body, headers: { ...signed(raw), "x-foundry-webhook": id }, duplex: "half" };
  const response = harness.behavior.fetchHttp("POST", "/webhook", init);
  await vi.advanceTimersByTimeAsync(1000);
  expect((await response).status).toBe(status);
  expect(cancel).toHaveBeenCalledOnce();
  expect(capture).not.toHaveBeenCalled();
});

it("rejects signed invalid JSON, UTF-8, identifiers and incomplete issue metadata without disclosure", async () => {
  const { harness, post, capture } = receiver();
  const invalid = [
    null,
    [],
    {},
    { ...opened, repository: { id: "1e2" } },
    { ...opened, issue: { ...issue, id: Number.MAX_SAFE_INTEGER + 1 } },
    { ...opened, issue: { ...issue, user: { id: -1 } } },
    { ...opened, issue: { ...issue, user: null } },
    { ...opened, issue: { ...issue, number: 1.5 } },
    { ...labeled, label: null },
    { ...labeled, issue: { ...issue, labels: ["bug", "triaged"] } },
  ];
  const badUtf8 = Buffer.from(raw);
  badUtf8[raw.indexOf("PRIVATE_TITLE")] = 0xff;
  for (const bytes of [badUtf8, Buffer.from("{PRIVATE"), ...invalid.map((data) => Buffer.from(JSON.stringify(data)))]) {
    const result = await post(bytes);
    expect(result.status).toBe(400);
    expect(await result.text()).toBe("");
  }
  expect(capture).not.toHaveBeenCalled();
  capture.mockImplementationOnce(() => {
    throw new Error("PRIVATE_CAPTURE");
  });
  const response = await post();
  expect(response.status).toBe(500);
  expect(await response.text()).toBe("");
  expect(harness.logEntries).toEqual([]);
});

it("only updates health on signed deliveries, separates errors, and resets on secret rotation", async () => {
  const { post, store, rotate } = receiver();
  const send = (bytes: Buffer<ArrayBuffer>, secret: string) => post(bytes, signed(bytes, secret));
  function health() {
    const hook = store.list()[0];
    if (!hook) throw new Error("Missing hook");
    return hook.health;
  }
  expect((await send(raw, "other")).status).toBe(401);
  expect(health()).toEqual({ configured: true, lastVerifiedAt: null, lastErrorAt: null });
  expect((await send(Buffer.from("{"), key)).status).toBe(400);
  expect(health().lastErrorAt).toBeTruthy();
  expect((await send(raw, key)).status).toBe(204);
  const result = health();
  expect(result.lastVerifiedAt).toBeTruthy();
  expect(result.lastErrorAt).toBeNull();

  expect(JSON.stringify(result)).not.toContain(key);
  rotate("replacement-secret");
  expect(health().lastVerifiedAt).toBeNull();
});

it("distinguishes merged and unmerged closures and deduplicates each closing instant", () => {
  const headers = new Headers({ "x-github-event": "pull_request" });
  const at = "2026-01-03T00:00:00.000Z";
  const close = (merged: boolean, closed_at = "2026-01-01T00:00:00Z") =>
    github.project(
      headers,
      { action: "closed", repository: opened.repository, pull_request: { ...issue, merged, closed_at } },
      at,
    );
  expect(close(true)).toMatchObject({ occurredAt: at, data: { action: "merged" } });
  expect(close(false)?.data).toMatchObject({ action: "closed" });
  expect(close(false)?.key).toBe(close(false)?.key);
  expect(close(false)?.key).not.toBe(close(false, "2026-01-02T00:00:00Z")?.key);
  expect(() => close(false, "invalid")).toThrow();
  expect(github.project(headers, { action: "synchronize", pull_request: issue }, at)).toBeUndefined();
});
