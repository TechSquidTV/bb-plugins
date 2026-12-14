import type { RefObject } from "react";
import type { CustomMapping, Hook } from "../../core/webhooks";
import { providerFor } from "../../core/sources";
import { Button } from "bb-plugins-ui";
import type { useCopy } from "../shared/copy";
import type { WebhookType } from "./kinds";
import { generateCredential } from "./webhook-tools";
import "./webhooks.css";

/**
 * The write-only credential input with Generate and Copy. The value stays in the input, never in state.
 * `uncopied` holds a generated value until it is copied, so the editor can warn before saving it.
 */
export function CredentialField({
  hook,
  type,
  auth,
  input,
  uncopied,
  copier,
}: {
  hook: Hook | undefined;
  type: WebhookType;
  auth: CustomMapping["auth"];
  input: RefObject<HTMLInputElement | null>;
  uncopied: RefObject<string>;
  copier: ReturnType<typeof useCopy>;
}) {
  const { status, setStatus, copy } = copier;
  return (
    <>
      <label>
        {hook
          ? type === "sentry.issue"
            ? "New client secret (only after rotating it in Sentry)"
            : "Replace credential (optional)"
          : providerFor(type) === "github"
            ? "GitHub signing secret"
            : type === "custom.webhook"
              ? auth === "bearer"
                ? "Bearer token"
                : "Signing secret"
              : "Sentry client secret"}
        <input
          type="password"
          autoComplete="new-password"
          ref={input}
          maxLength={1024}
          onChange={() => {
            uncopied.current = "";
            setStatus("");
          }}
        />
      </label>
      {type !== "sentry.issue" && (
        <div className="trg-actions">
          <Button
            onClick={() => {
              if (input.current)
                input.current.value = generateCredential(type === "custom.webhook" && auth === "standard");
              uncopied.current = input.current?.value ?? "";
              setStatus("Copy before saving. The saved credential cannot be displayed.");
            }}
          >
            Generate secret
          </Button>
          <Button
            onClick={() => {
              const text = input.current?.value;
              if (!text) {
                setStatus("Enter or generate a credential first.");
                return;
              }
              void copy(text, { copied: "Copied. Clear your clipboard after setup.", failed: "Copy failed." }).then(
                (ok) => {
                  if (ok) uncopied.current = "";
                },
              );
            }}
          >
            Copy credential
          </Button>
          <span role="status">{status}</span>
        </div>
      )}
      <p className="trg-muted">
        {type === "sentry.issue"
          ? "Foundry stored the client secret when you connected. Enter one here only if you rotated it in Sentry."
          : "Use a unique credential. Rotation revokes the old credential immediately by default."}
      </p>
    </>
  );
}
