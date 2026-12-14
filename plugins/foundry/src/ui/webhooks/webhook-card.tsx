import { Disclosure } from "../shared/disclosure";
import { useDraftChanges } from "../triggers/draft-navigation";
import { useState } from "react";
import type { Hook } from "../../core/webhooks";
import type { Project } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { useCopy } from "../shared/copy";
import { Confirm } from "../shared/dialog";

import { HealthBadge, healthState } from "./health";
import { idsOf, kinds, type WebhookType } from "./kinds";
import { WebhookDiagnostics } from "./webhook-tools";
import { WebhookEditor } from "./webhook-editor";
import { useWebhookWrites } from "./webhook-writes";
import "./webhooks.css";

function family(type: WebhookType) {
  return type === "github.pull_request" ? "Pull requests" : "Issues";
}

function familiesOf(hook: Hook) {
  return [...new Set(hook.settings.scopes.map((scope) => family(scope.type)))].join(" + ");
}

/** Where the sender must deliver and what to select there. Shared by the integration page and the Connect dialog. */
export function EndpointSetup({ hook }: { hook: Hook }) {
  const { status: copied, copy } = useCopy();
  const endpoint = hook.url ?? hook.path;
  return (
    <>
      <p className="trg-muted">
        {!hook.url && "Append this path to your dedicated HTTPS gateway. "}
        {hook.settings.provider === "github"
          ? "Select " + familiesOf(hook) + " and application/json in GitHub."
          : hook.settings.provider === "custom"
            ? "Send application/json with the configured authentication and mapped fields."
            : "The Sentry integration sends issue webhooks to this address. Foundry set it in Sentry when you connected."}
      </p>
      <span className="trg-endpoint">
        <code>{endpoint}</code>
        <Button
          onClick={() => {
            void copy(endpoint, { copied: "Copied", failed: "Copy failed" });
          }}
        >
          {hook.url ? "Copy webhook URL" : "Copy endpoint path"}
        </Button>
        <span role="status">{copied}</span>
      </span>
    </>
  );
}

export function WebhookCard({
  hook,
  projects,
  projectId,
  stale,
}: {
  hook: Hook;
  stale: boolean;
  projects: Project[];
  projectId: string;
}) {
  const { enable, remove } = useWebhookWrites();
  const [action, setAction] = useState<"Edit" | "Enable" | "Disable" | "Delete" | null>(null);
  useDraftChanges(action === "Edit");
  const pending = enable.isPending || remove.isPending;
  const error = enable.error ?? remove.error;
  const type = hook.settings.scopes[0]?.type;
  if (!type) return null;
  const kind = kinds[type];
  const families = familiesOf(hook);
  const target = { id: hook.id, generation: hook.generation };
  function apply() {
    const done = { onSuccess: () => setAction(null) };
    if (action === "Delete") remove.mutate(target, done);
    else enable.mutate({ ...target, enabled: action === "Enable" }, done);
  }
  return (
    <div className="trg-stack trg-hook-card">
      <div className="trg-actions">
        <strong>{hook.settings.label}</strong>
        <span className="trg-muted">
          {kind.title} {hook.settings.custom?.auth ?? families}
        </span>
        <span>{hook.enabled ? "Enabled" : "Disabled"}</span>
      </div>
      <HealthBadge state={healthState(hook.health, stale)} />
      <EndpointSetup hook={hook} />
      <ul>
        {hook.settings.scopes.map((s) => (
          <li key={JSON.stringify(s)}>
            {projects.find((p) => p.id === s.projectId)?.name ?? s.projectId} <code>{idsOf(kind, s.config)}</code>
            {hook.settings.provider === "github" && <span className="trg-muted"> ({family(s.type)})</span>}
          </li>
        ))}
      </ul>
      <Disclosure label={<>Linked triggers ({hook.triggers.length})</>}>
        {hook.triggers.map((t) => (
          <p key={t.id}>
            {t.name} <span className="trg-muted">in {t.projectId}</span> (
            {t.archived ? "archived" : t.enabled ? "enabled" : "disabled"})
          </p>
        ))}
      </Disclosure>
      <WebhookDiagnostics hook={hook} />
      {!action && (
        <div className="trg-actions">
          <Button onClick={() => setAction("Edit")}>Edit or rotate secret</Button>
          <Button onClick={() => setAction(hook.enabled ? "Disable" : "Enable")}>
            {hook.enabled ? "Disable" : "Enable"} webhook
          </Button>
          {!hook.enabled && !hook.triggers.length && (
            <Button onClick={() => setAction("Delete")}>Delete webhook</Button>
          )}
        </div>
      )}
      {action === "Edit" ? (
        <WebhookEditor
          hook={hook}
          type={type}
          projects={projects}
          projectId={projectId}
          close={() => setAction(null)}
        />
      ) : (
        action && (
          <Confirm
            title={action + " " + hook.settings.label + "?"}
            label={action}
            pending={pending}
            error={error}
            onClose={() => {
              setAction(null);
              enable.reset();
              remove.reset();
            }}
            onConfirm={apply}
          >
            <p>
              {action === "Disable"
                ? "Cancel unsent work and disable these triggers until manually reactivated: " +
                  (hook.triggers
                    .filter((t) => t.enabled)
                    .map((t) => t.name)
                    .join(", ") || "None")
                : action === "Enable"
                  ? "Accept authenticated deliveries from allowed resources. Foundry stay disabled until activated."
                  : "Remove this endpoint, its credential and delivery history."}
            </p>
          </Confirm>
        )
      )}
    </div>
  );
}
