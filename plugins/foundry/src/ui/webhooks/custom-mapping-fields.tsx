import { useId } from "react";
import type { CustomMapping } from "../../core/webhooks";
import { MappingPreview } from "./webhook-tools";
import "./webhooks.css";

export type MappingPaths = { eventName: string; deliveryId: string; status: string; resource: string; value: string };

const pathLabels: Record<keyof MappingPaths, string> = {
  eventName: "Event name path",
  deliveryId: "Unique delivery ID path",
  status: "Status path (optional)",
  resource: "Resource path (optional)",
  value: "Value path (optional)",
};

/** Authentication and JSON field paths of a custom webhook. Fixed once the webhook exists. */
export function CustomMappingFields({
  locked,
  auth,
  onAuth,
  paths,
  onPaths,
  mapping,
  allowed,
}: {
  locked: boolean;
  auth: CustomMapping["auth"];
  onAuth: (auth: CustomMapping["auth"]) => void;
  paths: MappingPaths;
  onPaths: (paths: MappingPaths) => void;
  mapping: object;
  /** Event names the webhook allows, for the mapping preview. */
  allowed: (string | undefined)[];
}) {
  const list = useId();
  return (
    <fieldset disabled={locked} className="trg-stack">
      <legend>Authentication and JSON mapping</legend>
      <label>
        Authentication
        <select
          value={auth}
          onChange={(e) => {
            const choice = e.target.value;
            onAuth(choice === "standard" || choice === "hmac" || choice === "bearer" ? choice : auth);
          }}
        >
          <option value="standard">Standard Webhooks (v1)</option>
          <option value="hmac">HMAC-SHA256</option>
          <option value="bearer">Bearer token (review only)</option>
        </select>
      </label>
      <p>
        {auth === "standard"
          ? "Use whsec_ followed by base64 of 16–64 random bytes. Deliveries must be signed within five minutes."
          : auth === "hmac"
            ? "Send X-Webhook-Signature-256 with sha256= and the raw body HMAC in hex."
            : "Send Authorization: Bearer followed by the token. Automatic tasks are unavailable."}
      </p>
      <p>
        Enter dot-separated paths to JSON scalars. Mapped fields are required and shared with approved readers. Leave
        optional paths blank to discard them. Create a new webhook to change this mapping.
      </p>
      {!locked && <MappingPreview list={list} mapping={mapping} allowed={allowed} />}
      {(["eventName", "deliveryId", "status", "resource", "value"] as const).map((field) =>
        field === "deliveryId" && auth === "standard" ? null : (
          <label key={field}>
            {pathLabels[field]}
            <input
              list={list}
              value={paths[field]}
              maxLength={160}
              placeholder={"data." + field}
              onChange={(e) => onPaths({ ...paths, [field]: e.target.value.trim() })}
            />
          </label>
        ),
      )}
    </fieldset>
  );
}
