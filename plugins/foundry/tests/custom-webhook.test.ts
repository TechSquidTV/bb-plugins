import { createHmac } from "node:crypto";
import { it, expect } from "vite-plus/test";
import { startHost, eventList } from "./host";
import { projectId } from "./fixtures";
import { managementContract } from "../src/management-contract";
import { customMapping } from "../src/core/webhooks";

const key = "private-test-signing-key";
const secret = "whsec_" + Buffer.from(key).toString("base64");
const eventName = "deployment.finished";
const body = JSON.stringify({
  type: eventName,
  data: { status: "failed", environment: "staging" },
  version: 42,
  ignored: "PRIVATE",
});
const settings = {
  label: "Deploy",
  provider: "custom",
  custom: {
    auth: "standard",
    eventName: "type",
    status: "data.status",
    resource: "data.environment",
    value: "version",
  },
  scopes: [{ type: "custom.webhook", projectId, config: { eventName } }],
};

it("validates paths, authentication and delivery identity before saving", () => {
  const valid = (custom: object, token = secret) =>
    managementContract["webhooks.save"].input.safeParse({ settings: { ...settings, custom }, secret: token }).success;
  expect(valid(settings.custom, key)).toBe(false);
  expect(valid({ ...settings.custom, deliveryId: "id" })).toBe(false);
  expect(valid({ ...settings.custom, auth: "bearer" })).toBe(false);
  for (const path of ["a..b", "__proto__.type", "constructor", "foo[0]", "a.b.c.d.e.f.g.h.i"])
    expect(customMapping.safeParse({ ...settings.custom, eventName: path }).success).toBe(false);
});

it("verifies Standard Webhooks, scopes events, projects scalars and deduplicates across reload", async () => {
  const host = startHost();
  const target = managementContract["webhooks.save"].output.parse(
    await host.harness.behavior.callRpc("webhooks.save", { settings, secret }),
  );
  await expect(
    host.harness.behavior.callRpc("webhooks.save", {
      settings: { ...settings, custom: { ...settings.custom, auth: "hmac", deliveryId: "id" } },
      secret: key,
    }),
  ).rejects.toMatchObject({ message: "credential_reused" });
  await expect(
    host.harness.behavior.callRpc("webhooks.save", {
      target,
      settings: { ...settings, custom: { ...settings.custom, status: "data.other" } },
    }),
  ).rejects.toMatchObject({ message: "invalid_config" });
  await host.harness.behavior.callRpc("webhooks.enable", { ...target, enabled: true });
  await host.json(
    "create",
    "watch",
    "--on",
    "custom.webhook",
    "--where",
    "eventName=" + eventName,
    "--where",
    "status=failed",
    "--webhook",
    target.id,
  );
  await host.json("enable", "watch", "--revision", "1");
  const send = async (text = body, offset = 0, signed = text, id = "msg_123") => {
    const timestamp = String(Math.floor(Date.now() / 1000) + offset);
    const signature = createHmac("sha256", key)
      .update("msg_123." + timestamp + ".")
      .update(signed)
      .digest("base64");
    return (
      await host.harness.behavior.fetchHttp("POST", "/webhook", {
        body: text,
        headers: {
          "content-type": "application/json",
          "x-foundry-webhook": target.id,
          "webhook-id": id,
          "webhook-timestamp": timestamp,
          "webhook-signature": "v1,bad v1," + signature,
        },
      })
    ).status;
  };
  for (const offset of [-301, 310]) expect(await send(body, offset)).toBe(401);
  expect(await send(body + " ", 0, body)).toBe(401);
  expect(await send(body, 0, body, "msg_other")).toBe(401);
  expect(await send(body.replace("42", "{}"))).toBe(400);
  expect(await send(body.replace(eventName, "unlisted"))).toBe(204);
  expect(await host.json("events", "watch")).toMatchObject({ items: [] });
  expect(await send()).toBe(204);
  await host.reload();
  expect(await send()).toBe(204);
  const { items } = eventList.parse(await host.json("events", "watch"));
  expect(items).toHaveLength(1);
  const id = items[0]!.id;
  const inspection = await host.json("inspect", "watch", "--event", id);
  expect(inspection).toMatchObject({
    duplicateCount: 1,
    event: { data: { eventName, status: "failed", resource: "staging", value: "42" } },
  });
  expect(JSON.stringify(inspection)).not.toMatch(/PRIVATE|msg_123/);
  expect(await host.json("test", "watch", "--event", id)).toMatchObject({
    outputs: { eventName, status: "failed", value: "42" },
  });
});

it("rejects unmapped filters when creating, editing or previewing a rebind", async () => {
  const host = startHost();
  const save = async (input: object) =>
    managementContract["webhooks.save"].output.parse(await host.harness.behavior.callRpc("webhooks.save", input)).id;
  const partial = await save({
    settings: { ...settings, custom: { auth: "standard", eventName: "type" } },
    secret,
  });
  const full = await save({ settings, secret: "whsec_" + Buffer.from(key + "-other").toString("base64") });
  const create = ["create", "watch", "--on", "custom.webhook", "--where", "eventName=" + eventName];
  for (const field of ["status", "value", "resource"]) {
    expect(await host.error(...create, "--where", field + "=test", "--webhook", partial)).toMatchObject({
      code: "unmapped_filter",
    });
  }
  await host.json(...create, "--where", "status=failed", "--webhook", full);
  const rebind = ["edit", "watch", "--revision", "1", "--webhook", partial];
  expect(await host.error(...rebind, "--preview")).toMatchObject({ code: "unmapped_filter" });
  expect(await host.error(...rebind)).toMatchObject({ code: "unmapped_filter" });
  expect(await host.json(...rebind, "--where", "status=")).toMatchObject({ webhookId: partial });
});
