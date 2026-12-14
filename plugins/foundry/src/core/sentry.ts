import { z } from "zod";
import { TriggerError } from "./errors";
import { webhookId } from "./model";
import { decimalId, id } from "./schema";
import { gatewayOrigin, webhookTarget } from "./webhooks";

/** A Sentry organization or project slug as Sentry accepts it in API paths. */
export const sentrySlug = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,99}$/i);

/** What Foundry keeps of an organization the Sentry CLI lists. Everything else is dropped. */
export const sentryOrganization = z.object({ slug: sentrySlug, name: z.string().max(200) });
/** What Foundry keeps of a project the Sentry CLI lists. The numeric ID is the one webhooks carry. */
export const sentryProject = z
  .object({ id: z.union([decimalId, z.int().nonnegative()]), slug: sentrySlug, name: z.string().max(200) })
  .transform(({ id, slug, name }) => ({ id: String(id), slug, name }));

/** The internal integration Sentry returns on creation. The secret goes to the credential store only. */
export const sentryApp = z.object({ slug: sentrySlug, clientSecret: z.string().min(16).max(1024) });
/** An integration as an organization lists it. Used to find one by the name Foundry gave it. */
export const sentryAppName = z.object({ slug: sentrySlug, name: z.string().max(200) });
/** One integration installation in an organization. Internal integrations install themselves. */
export const sentryInstallation = z.object({
  uuid: z.uuid().toLowerCase(),
  status: z.string().optional(),
  app: z.object({ slug: sentrySlug, uuid: z.uuid().optional() }),
});

// Only public identifiers cross the confirmation boundary.
const rotationTarget = z.strictObject({ slug: sentrySlug, installationId: z.uuid(), id: webhookId });

/** Connect Sentry projects of one organization to a BB project. */
export const sentryConnectInput = z.strictObject({
  projectId: id,
  organization: sentrySlug,
  gatewayOrigin: gatewayOrigin.optional(),
  rotate: rotationTarget.optional(),
  sentryProjectIds: z.array(decimalId).min(1).max(100),
});
export const sentryConnectResult = z.strictObject({
  webhook: webhookTarget,
  installationId: z.uuid(),
  /** True when Foundry created a new internal integration, false when it reused the organization's. */
  created: z.boolean(),
  projects: z.array(z.strictObject({ id: decimalId, slug: sentrySlug })),
});
export const sentrySetupResult = z.union([sentryConnectResult, z.strictObject({ rotationRequired: rotationTarget })]);
export type SentryConnectInput = z.infer<typeof sentryConnectInput>;
export type SentrySetupResult = z.infer<typeof sentrySetupResult>;

/** The body of a new internal integration: issue webhooks only, with the read scope they require. */
export function integrationBody(organization: string, name: string, webhookUrl: string) {
  return {
    name,
    organization,
    isInternal: true,
    verifyInstall: false,
    isAlertable: false,
    scopes: ["event:read"],
    events: ["issue"],
    webhookUrl,
    schema: {},
    overview: "Sends issue created and resolved webhooks to BB Foundry.",
  };
}

/** Sentry CLI list output is an array, or an object that wraps one with pagination metadata. */
function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    for (const key of ["data", "items", "results"]) {
      const inner: unknown = Reflect.get(value, key);
      if (Array.isArray(inner)) return inner;
    }
  }
  throw new TriggerError("sentry_invalid_response");
}

/** Keep only the entries that parse, so one odd entry does not hide the rest. */
export function parseEach<T extends z.ZodType>(schema: T, value: unknown): z.output<T>[] {
  const list = listOf(value);
  const entries = list.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  if (list.length && !entries.length) throw new TriggerError("sentry_invalid_response");
  return entries;
}
