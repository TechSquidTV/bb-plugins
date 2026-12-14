import { expect, it } from "vite-plus/test";
import { adapterFor } from "../src/webhooks/providers";
import { signHmac } from "./webhook-fixture";

const at = "2026-01-01T00:00:00.000Z";
const body = new TextEncoder().encode('{"ok":true}');
const key = "0123456789abcdef-secret";
const hex = signHmac(key, body);

it("checks each provider's credential header before the body", () => {
  const github = adapterFor({ provider: "github" });
  expect(github.accepts(new Headers())).toBe(false);
  expect(github.accepts(new Headers({ "x-hub-signature-256": "sha256=" + hex }))).toBe(true);
  expect(github.verify(key, new Headers({ "x-hub-signature-256": "sha256=" + hex }), body)).toBe(true);
  expect(github.isPing?.(new Headers({ "x-github-event": "ping" }))).toBe(true);

  const sentry = adapterFor({ provider: "sentry" });
  expect(sentry.accepts(new Headers({ "sentry-hook-signature": "not-hex" }))).toBe(false);
  expect(sentry.verify(key, new Headers({ "sentry-hook-signature": hex }), body)).toBe(true);
  expect(sentry.project(new Headers({ "sentry-hook-resource": "installation" }), {}, at)).toBeUndefined();

  const bearer = adapterFor({
    provider: "custom",
    custom: { auth: "bearer", eventName: "event", deliveryId: "id" },
  });
  expect(bearer.accepts(new Headers({ "x-webhook-signature-256": "sha256=" + hex }))).toBe(false);
  expect(bearer.verify(key, new Headers({ "x-foundry-bearer": key }), body)).toBe(true);
  expect(bearer.verify(key, new Headers({ "x-foundry-bearer": key + "x" }), body)).toBe(false);
});

it("stamps the projected occurrence with the delivery instant", () => {
  const hmac = adapterFor({
    provider: "custom",
    custom: { auth: "hmac", eventName: "event", deliveryId: "id" },
  });
  expect(hmac.accepts(new Headers({ "x-webhook-signature-256": "sha256=" + hex }))).toBe(true);
  expect(hmac.project(new Headers(), { event: "deploy", id: "d1" }, at)).toMatchObject({
    type: "custom.webhook",
    occurredAt: at,
    data: { eventName: "deploy" },
  });
  expect(() => hmac.project(new Headers(), { event: "deploy" }, at)).toThrow();
});
