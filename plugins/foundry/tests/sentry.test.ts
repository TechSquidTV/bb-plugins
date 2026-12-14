import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { signSentry, webhookReceiver } from "./webhook-fixture";

const anyTimestamp: unknown = expect.any(String);
const key = "fixture-only-sentry";
const payload = {
  action: "created",
  installation: { uuid: "B2AD44C3-F121-4E32-AAD0-9691D1526B4F" },
  actor: { name: "PRIVATE_ACTOR" },
  data: {
    issue: {
      id: "12345678901234567890123456789012",
      project: { id: "007", name: "PRIVATE_PROJECT" },
      title: "PRIVATE_TITLE 🐞",
    },
  },
};
const raw = Buffer.from(JSON.stringify(payload, null, 2) + "\r\n");
const maxBytes = 256 * 1024;

function signed(bytes: Uint8Array, signingKey = key) {
  return {
    "content-type": "application/json",
    "sentry-hook-resource": "issue",
    "sentry-hook-signature": signSentry(signingKey, bytes),
  };
}

function receiver() {
  return webhookReceiver(
    [
      {
        type: "sentry.issue",
        projectId: "proj_demo",
        config: { installationId: payload.installation.uuid.toLowerCase(), sentryProjectId: "007" },
      },
    ],
    key,
    raw,
    signed,
  );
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

it.each(["created", "resolved"])(
  "authenticates the exact %s bytes and projects only issue metadata",
  async (action) => {
    const { capture, post, harness } = receiver();
    const bytes = Buffer.from(raw.toString().replace("created", action));
    const headers = { ...signed(bytes), "content-type": "application/json; charset=UTF-8" };
    for (const id of ["first", "changed"]) {
      const result = await post(bytes, { ...headers, "request-id": id, "sentry-hook-timestamp": id });
      expect(result.status).toBe(204);
      expect(await result.text()).toBe("");
    }
    const expected = {
      type: "sentry.issue",
      subject: payload.data.issue.id,
      occurredAt: anyTimestamp,
      data: { installationId: payload.installation.uuid.toLowerCase(), sentryProjectId: "007", action },
      key: `${payload.data.issue.id}:${action}:`,
    };
    expect(capture.mock.calls).toEqual([[expected], [expected]]);
    expect(harness.logEntries).toEqual([]);
    expect(harness.inspection.sdk.calls).toEqual([]);
  },
);

it("preserves raw bytes across chunks split inside a UTF-8 character", async () => {
  const { harness, capture, id } = receiver();
  const split = raw.indexOf("🐞") + 1;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(raw.subarray(0, split));
      controller.enqueue(raw.subarray(split));
      controller.close();
    },
  });
  const headers = { ...signed(raw), "content-length": String(raw.byteLength) };
  const init = { body, headers: { ...headers, "x-foundry-webhook": id }, duplex: "half" };
  expect((await harness.behavior.fetchHttp("POST", "/webhook", init)).status).toBe(204);
  expect(capture).toHaveBeenCalledOnce();
});

it("rejects missing, malformed, duplicate, wrong and reserialized signatures before parsing", async () => {
  const { capture, post } = receiver();
  const headers = signed(raw);
  const valid = headers["sentry-hook-signature"];
  for (const value of [null, valid.slice(1), valid + "00", "z".repeat(64), valid + ", " + valid, "0".repeat(64)]) {
    const changed = new Headers(headers);
    if (value === null) changed.delete("sentry-hook-signature");
    else changed.set("sentry-hook-signature", value);
    expect((await post(raw, changed)).status).toBe(401);
  }
  expect((await post(Buffer.from(JSON.stringify(payload)), headers)).status).toBe(401);
  expect((await post(Buffer.from("{"), headers)).status).toBe(401);
  expect(capture).not.toHaveBeenCalled();
});

it("acknowledges authenticated non-issue resources without capture or refusal", async () => {
  const { post, capture, store } = receiver();
  const installation = Buffer.from('{"action":"created","installation":{"uuid":"PRIVATE"}}');
  const headers = { ...signed(installation), "sentry-hook-resource": "installation" };
  expect((await post(installation, { ...headers, "sentry-hook-signature": "0".repeat(64) })).status).toBe(401);
  const refused = store.list()[0]?.refused;
  for (const resource of ["installation", "", "event_alert", "issue, error"]) {
    expect((await post(installation, { ...headers, "sentry-hook-resource": resource })).status).toBe(204);
  }
  expect(capture).not.toHaveBeenCalled();
  const [hook] = store.list();
  expect(hook?.refused).toBe(refused);
  expect(hook?.recent.map(({ outcome }) => outcome)).toEqual(["ignored", "ignored", "ignored", "ignored"]);
});

it("acknowledges issue actions no trigger can select as ignored, never as errors", async () => {
  const { post, capture, store } = receiver();
  for (const action of ["assigned", "archived", "unresolved"]) {
    const bytes = Buffer.from(JSON.stringify({ ...payload, action }));
    expect((await post(bytes)).status).toBe(204);
  }
  // A supported action still needs its fields.
  expect((await post(Buffer.from(JSON.stringify({ ...payload, action: "resolved", data: {} })))).status).toBe(400);
  expect(capture).not.toHaveBeenCalled();
  const [hook] = store.list();
  expect(hook?.recent.map(({ outcome }) => outcome)).toEqual(["error", "ignored", "ignored", "ignored"]);
  expect(hook?.health.lastVerifiedAt).not.toBeNull();
});

it("rejects query strings and non-JSON media types", async () => {
  const { post, capture } = receiver();
  const headers = signed(raw);
  expect((await post(raw, headers, "/webhook?token=ignored")).status).toBe(400);
  for (const type of [
    "",
    "text/plain",
    "application/jsonp",
    "application/json; charset=latin1",
    "application/json, text/plain",
    "application/json; other=x",
  ]) {
    expect((await post(raw, { ...headers, "content-type": type })).status).toBe(415);
  }
  expect((await post(raw, { ...headers, "content-encoding": "gzip" })).status).toBe(415);
  expect(capture).not.toHaveBeenCalled();
});

it("rejects signed invalid UTF-8, invalid JSON and invalid fields without logging input", async () => {
  const { harness, capture, post } = receiver();
  const invalid = Buffer.from(raw);
  invalid[invalid.indexOf("PRIVATE_TITLE")] = 0xff;
  expect((await post(invalid)).status).toBe(400);
  expect((await post(Buffer.from("{PRIVATE"))).status).toBe(400);
  const issue = payload.data.issue;
  for (const fields of [
    { action: 7 },
    { installation: { uuid: "PRIVATE" } },
    { data: {} },
    ...[123, "", "-1", "1e5", "1".repeat(33)].flatMap((id) => [
      { data: { issue: { ...issue, id } } },
      { data: { issue: { ...issue, project: { id } } } },
    ]),
  ]) {
    expect((await post(Buffer.from(JSON.stringify({ ...payload, ...fields })))).status).toBe(400);
  }
  expect(capture).not.toHaveBeenCalled();
  expect(harness.logEntries).toEqual([]);
});

it("bounds declared and actual byte counts, including an unfinished chunked body", async () => {
  const { harness, capture, post, id } = receiver();
  const full = Buffer.concat([raw, Buffer.alloc(maxBytes - raw.length, 32)]);
  expect((await post(full)).status).toBe(204);
  expect((await post(raw, { ...signed(raw), "content-length": String(maxBytes + 1) })).status).toBe(413);
  expect((await post(raw, { ...signed(raw), "content-length": "10" })).status).toBe(413);
  expect((await post(raw, { ...signed(raw), "content-length": "1e3" })).status).toBe(400);
  expect((await post(raw, { ...signed(raw), "content-length": String(raw.length + 1) })).status).toBe(400);
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(full);
      controller.enqueue(Buffer.from(" "));
    },
    cancel,
  });
  const init = { body, headers: { ...signed(full), "x-foundry-webhook": id }, duplex: "half" };
  expect((await harness.behavior.fetchHttp("POST", "/webhook", init)).status).toBe(413);
  expect(cancel).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledTimes(1);
});

it("cancels stalled bodies without accepting a signed prefix", async () => {
  const { harness, capture, id } = receiver();
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(raw);
    },
  });
  const init = { body, headers: { ...signed(raw), "x-foundry-webhook": id }, duplex: "half" };
  const response = harness.behavior.fetchHttp("POST", "/webhook", init);
  await vi.advanceTimersByTimeAsync(1000);
  expect((await response).status).toBe(408);
  expect(capture).not.toHaveBeenCalled();
});

it("keeps capture errors out of host responses and logs", async () => {
  const { harness, capture, post } = receiver();
  capture.mockImplementation(() => {
    throw new Error("PRIVATE_STORAGE");
  });
  const result = await post();
  expect(result.status).toBe(500);
  expect(await result.text()).toBe("");
  expect(harness.logEntries).toEqual([]);
});

it("identifies a Sentry occurrence by issue and action, not by request bytes", async () => {
  const { capture, post } = receiver();
  const send = (body: object) => {
    const bytes = Buffer.from(JSON.stringify(body));
    return post(bytes, signed(bytes));
  };
  const issue = { ...payload.data.issue, lastSeen: "2026-12-12T06:00:00Z" };
  // A retry may be re-serialized with changed counters. A regression advances lastSeen.
  await send({ ...payload, data: { issue } });
  await send({ data: { issue: { ...issue, count: "2" } }, installation: payload.installation, action: "created" });
  await send({ ...payload, action: "resolved", data: { issue } });
  await send({ ...payload, action: "resolved", data: { issue: { ...issue, count: "3" } } });
  await send({ ...payload, action: "resolved", data: { issue: { ...issue, lastSeen: "2026-12-13T06:00:00Z" } } });
  expect(capture.mock.calls.map(([{ key }]) => key)).toEqual([
    `${issue.id}:created:`,
    `${issue.id}:created:`,
    `${issue.id}:resolved:2026-12-12T06:00:00Z`,
    `${issue.id}:resolved:2026-12-12T06:00:00Z`,
    `${issue.id}:resolved:2026-12-13T06:00:00Z`,
  ]);
});
