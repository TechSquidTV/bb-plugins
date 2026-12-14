import type { ExternalType, Occurrence } from "../../core/sources";
import type { WebhookSettings } from "../../core/webhooks";
import { customAdapter } from "./custom";
import { github } from "./github";
import { sentry } from "./sentry";

/** An occurrence a webhook can deliver. */
export type ExternalOccurrence = Extract<Occurrence, { type: ExternalType }>;

/**
 * How one kind of sender authenticates and what its deliveries mean. The receiver calls each step
 * once: `accepts` before reading the body, `verify` per candidate key, then `project` and `isPing`
 * after authentication. Implementations read only the headers they name and never log.
 */
export interface WebhookAdapter {
  /** Whether the request carries a well-formed credential. A refusal skips reading the body. */
  accepts(headers: Headers): boolean;
  /** Authenticate the exact body with one candidate key. */
  verify(key: string, headers: Headers, body: Uint8Array): boolean;
  /**
   * Project an authenticated payload to allowlisted metadata observed at `at`. Undefined
   * acknowledges a delivery no source handles. Throws on a malformed payload.
   */
  project(headers: Headers, payload: unknown, at: string): ExternalOccurrence | undefined;
  /** An authenticated delivery that only checks the endpoint. */
  isPing?(headers: Headers): boolean;
}

const builtIn = { github, sentry } satisfies Record<Exclude<WebhookSettings["provider"], "custom">, WebhookAdapter>;

/** The adapter for a webhook's settings. A custom adapter is built from its mapping. */
export function adapterFor(settings: Pick<WebhookSettings, "provider" | "custom">): WebhookAdapter {
  if (settings.provider !== "custom") return builtIn[settings.provider];
  // The settings schema requires a mapping exactly for custom webhooks.
  if (!settings.custom) throw new Error("custom_mapping_missing");
  return customAdapter(settings.custom);
}
