import { z } from "zod";
import { sentryAction } from "../../core/sources";
import { decimalId } from "../../core/schema";
import { verifyHmac } from "../verify";
import type { ExternalOccurrence, WebhookAdapter } from ".";

const envelope = z.object({ action: z.string() });
const issuePayload = z.object({
  installation: z.object({ uuid: z.uuid().toLowerCase() }),
  data: z.object({
    issue: z.object({ id: decimalId, project: z.object({ id: decimalId }), lastSeen: z.string().max(64).optional() }),
  }),
});

/** Project an issue webhook to allowlisted metadata, or undefined when no source action applies. */
function sentryOccurrence(payload: unknown, at: string): ExternalOccurrence | undefined {
  // The integration subscribes to every issue action. Acknowledge the ones no trigger can select,
  // such as assigned, archived and unresolved, without reading the rest of the payload.
  const action = sentryAction.safeParse(envelope.parse(payload).action);
  if (!action.success) return;
  const {
    installation,
    data: { issue },
  } = issuePayload.parse(payload);
  return {
    type: "sentry.issue",
    subject: issue.id,
    occurredAt: at,
    data: { installationId: installation.uuid, sentryProjectId: issue.project.id, action: action.data },
    // Identify what happened, not the request bytes, so a re-serialized retry is still a duplicate.
    // An issue is created once. It can be resolved again after it regresses, which advances lastSeen.
    key: [issue.id, action.data, action.data === "resolved" ? (issue.lastSeen ?? "") : ""].join(":"),
  };
}

const signature = (headers: Headers) => headers.get("sentry-hook-signature")?.match(/^[0-9a-f]{64}$/i)?.[0];

/** Sentry signs the body with HMAC-SHA256 as bare hex. */
export const sentry: WebhookAdapter = {
  accepts: (headers) => signature(headers) !== undefined,
  verify: (key, headers, body) => verifyHmac(key, body, signature(headers)),
  // Acknowledge other resources, such as installation, after authentication.
  project: (headers, payload, at) =>
    headers.get("sentry-hook-resource") === "issue" ? sentryOccurrence(payload, at) : undefined,
};
