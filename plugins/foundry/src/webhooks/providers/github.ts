import { z } from "zod";
import { positiveId } from "../../core/schema";
import { sha256Header, verifyHmac } from "../verify";
import type { ExternalOccurrence, WebhookAdapter } from ".";

const id = z.union([z.int().positive().transform(String), positiveId]);
const identified = z.object({ id });
const envelope = z.object({
  action: z.string(),
  pull_request: z.unknown().optional(),
  issue: z.object({ pull_request: z.unknown().optional() }).optional(),
});
const numbered = identified.extend({ number: z.int().positive(), user: identified });
const pullPayload = z.object({ repository: identified, pull_request: numbered });
const closure = z.object({ merged: z.boolean(), closed_at: z.iso.datetime({ offset: true }) });
const issuePayload = z.object({
  repository: identified,
  issue: numbered,
});
const triageLabels = ["bug", "triaged"];
const label = z.object({ name: z.string() });
const labeledPayload = z.object({ label, issue: z.object({ state: z.string(), labels: z.array(label) }) });

/** Project a GitHub delivery to allowlisted metadata, or undefined when no source action applies. */
function githubOccurrence(headers: Headers, payload: unknown, at: string): ExternalOccurrence | undefined {
  const event = headers.get("x-github-event");
  if (!event) throw new Error("Missing event");
  if (event === "pull_request") {
    const meta = envelope.parse(payload);
    if (meta.issue || (meta.action !== "opened" && meta.action !== "closed")) return;
    const { repository, pull_request: pull } = pullPayload.parse(payload);
    const closed = meta.action === "closed" ? closure.parse(meta.pull_request) : undefined;
    const action = closed ? (closed.merged ? "merged" : "closed") : "opened";
    return {
      type: "github.pull_request",
      subject: pull.id,
      occurredAt: at,
      data: { repositoryId: repository.id, action, authorId: pull.user.id, pullRequestNumber: pull.number },
      key: JSON.stringify([pull.id, action, closed?.closed_at]),
    };
  }
  if (event !== "issues") return;
  const meta = envelope.parse(payload);
  if (meta.pull_request !== undefined || meta.issue?.pull_request !== undefined) return;
  if (meta.action !== "opened" && meta.action !== "labeled") return;

  const { repository, issue } = issuePayload.parse(payload);
  if (meta.action === "labeled") {
    const added = labeledPayload.parse(payload);
    if (added.issue.state !== "open" || !triageLabels.includes(added.label.name)) return;
    const labels = new Set(added.issue.labels.map(({ name }) => name));
    if (!triageLabels.every((name) => labels.has(name))) return;
  }
  const action = meta.action === "opened" ? "opened" : "triaged";
  return {
    type: "github.issue",
    subject: issue.id,
    occurredAt: at,
    data: { repositoryId: repository.id, action, authorId: issue.user.id, issueNumber: issue.number },
    // An issue opens once and becomes triaged once per retention window, however often GitHub redelivers.
    key: issue.id + ":" + action,
  };
}

const signature = (headers: Headers) => sha256Header(headers.get("x-hub-signature-256"));

/** GitHub signs the body with HMAC-SHA256 and sends a ping when a webhook is created. */
export const github: WebhookAdapter = {
  accepts: (headers) => signature(headers) !== undefined,
  verify: (key, headers, body) => verifyHmac(key, body, signature(headers)),
  project: githubOccurrence,
  isPing: (headers) => headers.get("x-github-event") === "ping",
};
