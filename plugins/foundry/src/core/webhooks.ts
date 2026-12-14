import { z } from "zod";
import { displayName, revision, webhookId } from "./model";
import { id, timestamp, variants } from "./schema";
import {
  externalSources,
  externalType,
  route,
  sourceOf,
  webhookProvider,
  providerFor,
  type ConfigValues,
  type EventType,
} from "./sources";

/** Public base only. Credentials, paths, queries and fragments never enter a delivery URL. */
export const gatewayOrigin = z
  .string()
  .trim()
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && (value === url.origin || value === url.origin + "/");
    } catch {
      return false;
    }
  })
  .transform((value) => value.replace(/\/$/, ""));

export const mappingPath = z
  .string()
  .max(160)
  .regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){0,7}$/)
  .refine((value) => !value.split(".").some((key) => ["__proto__", "constructor", "prototype"].includes(key)));
export const customMapping = z
  .strictObject({
    auth: z.enum(["standard", "hmac", "bearer"]),
    eventName: mappingPath,
    deliveryId: mappingPath.optional(),
    status: mappingPath.optional(),
    resource: mappingPath.optional(),
    value: mappingPath.optional(),
  })
  .refine((m) => (m.auth === "standard" ? !m.deliveryId : Boolean(m.deliveryId)));
export type CustomMapping = z.infer<typeof customMapping>;
/** A delivery ID from a header or the mapped payload path. */
export const messageId = z.string().regex(/^[A-Za-z0-9_:-]{1,200}$/);

// Each configured path is required. Never traverse prototypes, stringify objects or retain the original envelope.
function scalar(payload: unknown, path: string) {
  let current = payload;
  for (const key of path.split(".")) {
    if (!current || typeof current !== "object" || Array.isArray(current) || !Object.hasOwn(current, key))
      throw new Error("invalid_path");
    current = Reflect.get(current, key);
  }
  if (typeof current === "string") return current;
  if (
    typeof current === "boolean" ||
    (typeof current === "number" &&
      Number.isFinite(current) &&
      (!Number.isInteger(current) || Number.isSafeInteger(current)))
  )
    return String(current);
  throw new Error("invalid_scalar");
}

/** Read the mapped delivery ID and fields from a custom payload. Throws when a mapped path is missing. */
export function projectCustom(mapping: CustomMapping, payload: unknown, headerId: string | null) {
  const id = messageId.parse(mapping.deliveryId ? scalar(payload, mapping.deliveryId) : headerId);
  const read = (path?: string) => (path ? scalar(payload, path) : "");
  const data = sourceOf("custom.webhook").data.parse({
    eventName: read(mapping.eventName),
    status: read(mapping.status),
    resource: read(mapping.resource),
    value: read(mapping.value),
  });
  return { id, data };
}
/** The custom webhook fields a sender fills with any printable text. A mapping may leave each out. */
export const customTextFields = ["status", "resource", "value"] as const;
export function unmappedFields(mapping: CustomMapping | undefined) {
  return customTextFields.filter((field) => !mapping?.[field]);
}
export type Unmapped = ReturnType<typeof unmappedFields>;
export function unmappedFilters(mapping: CustomMapping | undefined, config: ConfigValues) {
  return mapping ? unmappedFields(mapping).filter((field) => config[field] !== undefined) : [];
}
/** One project and resource a webhook may deliver to. */
const scope = variants(
  externalSources.map((s) => {
    if (!s.scopeSchema) throw new Error("missing_webhook_scope");
    return s.scopeSchema;
  }),
);
export type Scope = z.infer<typeof scope>;
export function permits(entry: Scope, projectId: string, type: EventType, config: ConfigValues) {
  return (
    entry.projectId === projectId && entry.type === type && route(type, entry.config, "") === route(type, config, "")
  );
}
export const webhookSettings = z
  .strictObject({
    label: displayName,
    provider: webhookProvider,
    custom: customMapping.optional(),
    scopes: z.array(scope).min(1).max(100),
  })
  .refine(
    ({ provider, scopes, custom }) =>
      (provider === "custom") === Boolean(custom) &&
      scopes.every((s) => providerFor(s.type) === provider) &&
      new Set(scopes.map((s) => JSON.stringify(s))).size === scopes.length,
    "Choose distinct resources for this provider.",
  );
export type WebhookSettings = z.infer<typeof webhookSettings>;
/** A webhook at one generation. Writes name the generation they expect. */
export const webhookTarget = z.strictObject({ id: webhookId, generation: revision });
export const storedHook = webhookTarget.extend({
  settings: webhookSettings,
  enabled: z.boolean(),
  credential: z.uuidv4(),
});
export type StoredHook = z.infer<typeof storedHook>;
export const delivery = z.strictObject({
  at: timestamp,
  previousKey: z.literal(true).optional(),
  failure: z.enum(["payload", "capture"]).optional(),
  outcome: z.enum(["test", "ping", "ignored", "accepted", "rejected", "error", "duplicate"]),
  type: externalType.nullable(),
  matches: z.int().nonnegative(),
});
export type Delivery = z.infer<typeof delivery>;
const instant = timestamp.nullable();
const providerHealth = z.strictObject({
  configured: z.boolean(),
  lastVerifiedAt: instant,
  lastErrorAt: instant,
});
export type ProviderHealth = z.infer<typeof providerHealth>;
export const webhookSummary = storedHook.omit({ credential: true }).extend({
  overlapUntil: timestamp.optional(),
  path: z.string(),
  url: z.url().optional(),
  health: providerHealth,
  triggers: z.array(z.strictObject({ id, name: id, projectId: id, enabled: z.boolean(), archived: z.boolean() })),
  recent: z.array(delivery),
  refused: z.int().nonnegative(),
});
export type Hook = z.infer<typeof webhookSummary>;
export const webhookSecret = z
  .string()
  .min(16)
  .max(1024)
  .regex(/^[!-~]+$/);
export const standardSecret = z
  .string()
  .regex(/^whsec_[A-Za-z0-9+/]+={0,2}$/)
  .refine((value) => {
    try {
      const bytes = atob(value.slice(6));
      return bytes.length >= 16 && bytes.length <= 64 && btoa(bytes) === value.slice(6);
    } catch {
      return false;
    }
  });
