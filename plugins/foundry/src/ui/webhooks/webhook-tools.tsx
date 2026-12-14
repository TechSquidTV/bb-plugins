import { Disclosure } from "../shared/disclosure";
import { useState } from "react";
import { customMapping, mappingPath, projectCustom, type Delivery, type Hook } from "../../core/webhooks";
import { Button } from "bb-plugins-ui";

import { plural } from "../shared/text";
import { formatDateTime, Time } from "../shared/time";
import "./webhooks.css";

export function generateCredential(standard: boolean) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return standard
    ? "whsec_" + btoa(String.fromCharCode(...bytes))
    : Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Collect bounded suggestions from object keys only. Do not retain sample values in the editor's draft.
function suggestions(value: unknown, keys: string[], prefix = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (keys.length >= 100) return;
    const path = prefix + key;
    if (key.includes(".") || !mappingPath.safeParse(path).success) continue;
    if (child && typeof child === "object") suggestions(child, keys, path + ".");
    else if (child !== null) keys.push(path);
  }
}

export function MappingPreview({
  mapping,
  list,
  allowed,
}: {
  mapping: object;
  list: string;
  allowed: (string | undefined)[];
}) {
  const [sample, setSample] = useState("");
  const keys: string[] = [];
  function preview() {
    if (!sample) return null;
    if (new TextEncoder().encode(sample).length > 256 * 1024) return "Sample exceeds 256 KiB.";
    let value: unknown;
    try {
      value = JSON.parse(sample);
    } catch {
      return "Enter valid JSON.";
    }
    suggestions(value, keys);
    const parsed = customMapping.safeParse(mapping);
    if (!parsed.success) return "Check the required paths and path syntax.";
    try {
      const { data } = projectCustom(parsed.data, value, "preview");
      return (
        <>
          <pre>{JSON.stringify(data, null, 2)}</pre>
          {!allowed.includes(data.eventName) && <p>This event name is outside the allowed list.</p>}
        </>
      );
    } catch {
      return "Check that every mapped path resolves to a valid scalar and the delivery ID and event name are valid.";
    }
  }
  const result = preview();
  return (
    <Disclosure
      className="trg-sample"
      onChange={(expanded) => {
        if (!expanded) setSample("");
      }}
      label="Preview JSON mapping"
    >
      <p>Paste a redacted example, then choose paths below. This stays in this panel and clears when closed.</p>
      <label>
        Sample JSON
        <textarea
          value={sample}
          autoComplete="off"
          spellCheck={false}
          rows={5}
          maxLength={262145}
          onChange={(e) => setSample(e.target.value)}
        />
      </label>
      <datalist id={list}>
        {keys.map((key) => (
          <option key={key} value={key} />
        ))}
      </datalist>
      <div aria-live="polite">{result}</div>
      <Button onClick={() => setSample("")}>Clear sample</Button>
    </Disclosure>
  );
}

function explanation(d: Delivery) {
  switch (d.outcome) {
    case "test":
      return "Test authenticated. No trigger evaluated.";
    case "ping":
      return "GitHub verified the endpoint. No issue was sent.";
    case "ignored":
      return "The provider event or action is unsupported.";
    case "rejected":
      return "No allowed project matched this resource or event name.";
    case "duplicate":
      return "Already recorded. No new firing.";
    case "accepted":
      return d.matches
        ? "Check Activity → Event history for matching triggers."
        : "In scope with no matches. Check enabled triggers, pause state and filters.";
    case "error":
      return d.failure === "payload"
        ? "Invalid JSON or event fields. Check the sender format and mapping."
        : d.failure === "capture"
          ? "Capture failed. Check storage and retry."
          : "Check the sender format and service health.";
  }
}

export function WebhookDiagnostics({ hook }: { hook: Hook }) {
  const mode = hook.settings.custom?.auth ?? hook.settings.provider;
  const endpoint = hook.url && !hook.url.includes("'") ? hook.url : undefined;
  return (
    <>
      <p>
        {mode === "bearer"
          ? "Bearer tokens require manual task review."
          : mode === "standard"
            ? "Standard Webhooks signatures require a timestamp within five minutes."
            : "HMAC-SHA256 signatures have no timestamp check."}
      </p>
      {hook.overlapUntil && (
        <p role="status">
          Previous key accepted until {formatDateTime(hook.overlapUntil, { timeStyle: "medium" })}. Save another edit to
          revoke it now.
        </p>
      )}
      <Disclosure className="trg-sample" label="Test webhook">
        <p>
          Enable reception first. After installing workspace dependencies, run the command below from{" "}
          <code>plugins/foundry</code> with Node 22.19 or later. Confirm the HTTPS destination before entering your
          credential. The test sends only <code>{'{"bbWebhookTest":true}'}</code> and never fires a trigger.
        </p>
        {!endpoint && <p>Replace GATEWAY_ORIGIN with your dedicated HTTPS gateway origin, including the port.</p>}
        <pre>
          node examples/test-webhook.ts {mode} '{endpoint ?? "GATEWAY_ORIGIN" + hook.path}'
        </pre>
        <p>
          Check Recent deliveries for a new test using the current key. This checks delivery and authentication only.
        </p>
      </Disclosure>
      <p className="trg-muted">{hook.refused} requests refused before verification since reload or rotation.</p>
      <Disclosure label={<>Recent deliveries ({hook.recent.length})</>}>
        {!hook.recent.length && <p>No authenticated deliveries yet.</p>}
        {hook.recent.map((d, i) => (
          <div key={i}>
            <div className="trg-actions">
              <strong>{d.outcome}</strong>
              <span>{plural(d.matches, "match", "matches")}</span>
              {d.previousKey && <span>Previous key</span>}
              <span className="trg-muted">
                <Time value={d.at} />
              </span>
            </div>
            <p>{explanation(d)}</p>
          </div>
        ))}
      </Disclosure>
    </>
  );
}
