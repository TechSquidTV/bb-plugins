import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { CustomMapping } from "../core/webhooks";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** SHA-256 of a string as hex. */
export const sha256Hex = (text: string) => digest(text).toString("hex");

/** The bytes a credential signs with. A Standard Webhooks key is base64 after its `whsec_` prefix. */
export function credentialBytes(key: string, mapping?: CustomMapping) {
  return mapping?.auth === "standard" ? Buffer.from(key.slice(6), "base64") : Buffer.from(key);
}

/** The hex digest of a `sha256=<hex>` signature header, or undefined when malformed. */
export function sha256Header(value: string | null) {
  return value?.match(/^sha256=([0-9a-f]{64})$/i)?.[1];
}

/** Constant-time check of an HMAC-SHA256 hex digest over the exact body. */
export function verifyHmac(key: string, body: Uint8Array, hex: string | undefined) {
  return (
    !!hex &&
    /^[0-9a-f]{64}$/i.test(hex) &&
    timingSafeEqual(createHmac("sha256", key).update(body).digest(), Buffer.from(hex, "hex"))
  );
}

/** Constant-time comparison of a presented token with the key. Hashing first hides the length. */
export function sameToken(supplied: string | null, key: string) {
  return !!supplied && timingSafeEqual(digest(supplied), digest(key));
}
