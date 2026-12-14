// Shared by the receiver and examples/webhook-gateway.ts, which Node runs directly.
// Keep this file free of imports and non-erasable TypeScript.

/** Largest accepted request body. */
export const maxBodyBytes = 256 * 1024;
/** Requests started per minute and in progress at once, across every webhook. */
export const installationBudget = { perMinute: 600, concurrent: 16 } as const;
/** Requests started per minute and in progress at once, for one enabled webhook. */
export const webhookBudget = { perMinute: 120, concurrent: 4 } as const;

/** The gateway names the webhook in this header. The ID is public. */
export const webhookIdHeader = "x-foundry-webhook";
/** The gateway moves a Bearer token here, so BB never reads a sender credential as a BB session. */
export const bearerHeader = "x-foundry-bearer";
/** Request headers a provider reads. The gateway forwards only these, plus the two above. */
export const providerHeaders = [
  "content-type",
  "content-encoding",
  "sentry-hook-resource",
  "sentry-hook-signature",
  "x-github-event",
  "x-hub-signature-256",
  "webhook-id",
  "webhook-timestamp",
  "webhook-signature",
  "x-webhook-signature-256",
] as const;
