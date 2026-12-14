import { createHmac, timingSafeEqual } from "node:crypto";
import { messageId, projectCustom, standardSecret, type CustomMapping } from "../../core/webhooks";
import { bearerHeader } from "../limits";
import { credentialBytes, sameToken, sha256Header, sha256Hex, verifyHmac } from "../verify";
import type { WebhookAdapter } from ".";

const standardSignature = /^v1,[a-zA-Z0-9+/]{43}=$/;

function verifyStandard(mapping: CustomMapping, headers: Headers, key: string, body: Uint8Array) {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  if (
    !messageId.safeParse(id).success ||
    !timestamp ||
    !/^[0-9]{1,12}$/.test(timestamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300 ||
    !standardSecret.safeParse(key).success
  )
    return false;
  const expected = createHmac("sha256", credentialBytes(key, mapping))
    .update(id + "." + timestamp + ".")
    .update(body)
    .digest("base64");
  return (headers.get("webhook-signature") ?? "")
    .split(" ")
    .some(
      (signature) =>
        standardSignature.test(signature) && timingSafeEqual(Buffer.from(signature.slice(3)), Buffer.from(expected)),
    );
}

const hmacSignature = (headers: Headers) => sha256Header(headers.get("x-webhook-signature-256"));

/** A custom webhook: its mapping selects the authentication and the fields to project. */
export function customAdapter(mapping: CustomMapping): WebhookAdapter {
  return {
    accepts(headers) {
      switch (mapping.auth) {
        case "bearer":
          return headers.has(bearerHeader);
        case "hmac":
          return hmacSignature(headers) !== undefined;
        case "standard":
          return headers.has("webhook-signature");
      }
    },
    verify(key, headers, body) {
      switch (mapping.auth) {
        case "bearer":
          return sameToken(headers.get(bearerHeader), key);
        case "hmac":
          return verifyHmac(key, body, hmacSignature(headers));
        case "standard":
          return verifyStandard(mapping, headers, key, body);
      }
    },
    project(headers, payload, at) {
      const { id, data } = projectCustom(mapping, payload, headers.get("webhook-id"));
      const subject = sha256Hex(id);
      return { type: "custom.webhook", key: subject, subject, occurredAt: at, data };
    },
  };
}
