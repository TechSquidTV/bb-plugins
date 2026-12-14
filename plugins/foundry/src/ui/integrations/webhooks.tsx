import { Disclosure } from "../shared/disclosure";
import { useState } from "react";
import { providerFor, sourceOf } from "../../core/sources";
import type { Project } from "../data/queries";
import { WebhookCard } from "../webhooks/webhook-card";
import { WebhookEditor } from "../webhooks/webhook-editor";
import { SentryConnect } from "../webhooks/sentry-connect";
import { Button } from "bb-plugins-ui";
import { IconLabel } from "../shared/icon";
import { idsOf, kinds, savedLabel, type WebhookType } from "../webhooks/kinds";
import { useResources } from "../webhooks/resources";
import { QueryStatus } from "../shared/query-status";
import { useDraftChanges } from "../triggers/draft-navigation";
import type { Access } from "./access";
import { SavedResources } from "./saved-resources";
import "../settings/settings.css";

export function WebhookIntegration({
  type,
  connect,
  project,
  projects,
  access,
}: {
  type: WebhookType;
  connect: string;
  project: Project;
  projects: Project[];
  access: Access;
}) {
  const { health } = access;
  const resources = useResources(project.id, type);
  const status = access.status(providerFor(type));
  const hooks = (health.data ?? []).filter((hook) => hook.settings.provider === providerFor(type));
  const local = access.providers.get(providerFor(type))?.hooks ?? [];
  const [adding, setAdding] = useState(false);
  const [advanced, setAdvanced] = useState<boolean>();
  useDraftChanges(adding);
  const close = (id?: string) => {
    setAdding(false);
    if (id) setAdvanced(true);
  };
  const kind = kinds[type];
  return (
    <>
      <div className="trg-integration-line">
        <h3>Connections in {project.name}</h3>
        {!adding && (
          <Button tone="primary" onClick={() => setAdding(true)}>
            <IconLabel name="Plus">{connect}</IconLabel>
          </Button>
        )}
      </div>
      <QueryStatus query={health} loading="Checking…" fallback="Could not check webhook delivery status." />
      {health.data && !local.length && !adding && <p className="trg-muted">No connections in this project yet.</p>}
      {adding &&
        (type === "sentry.issue" ? (
          <SentryConnect
            project={project}
            legend={`Connect a Sentry project to ${project.name}`}
            onConnected={() => close()}
            onCancel={() => close()}
          />
        ) : (
          <WebhookEditor type={type} projects={projects} projectId={project.id} close={close} />
        ))}
      {local.map((hook) => (
        <div className="trg-card trg-stack" key={hook.id}>
          <div className="trg-integration-line">
            <strong>{hook.settings.label}</strong>
            <span>{hook.enabled ? "Enabled" : "Disabled"}</span>
          </div>
          <ul className="trg-stack">
            {hook.settings.scopes
              .filter((s) => s.projectId === project.id)
              .map((scope) => (
                <li key={JSON.stringify(scope)}>
                  <span className="trg-muted">{sourceOf(scope.type).title}</span>{" "}
                  {savedLabel(resources.data?.items, kind, scope.config) ?? idsOf(kind, scope.config)}
                </li>
              ))}
          </ul>
        </div>
      ))}
      <SavedResources resources={resources} type={type} projectId={project.id} projectName={project.name} />
      <Disclosure
        className="trg-settings-details"
        open={advanced ?? (status === "disabled" || status === "attention")}
        onChange={setAdvanced}
        label={<>Advanced configuration for all projects ({hooks.length})</>}
      >
        <div className="trg-stack">
          <p className="trg-muted">
            Endpoints, credentials and recent deliveries are shared. Changes affect every project listed on a webhook.
          </p>
          {hooks.map((hook) => (
            <WebhookCard
              key={hook.id + hook.generation}
              stale={Boolean(health.error)}
              hook={hook}
              projects={projects}
              projectId={project.id}
            />
          ))}
        </div>
      </Disclosure>
      {health.data && (
        <div className="trg-settings-footer">
          <Button tone="ghost" disabled={health.isFetching} onClick={() => void health.refetch()}>
            <IconLabel name="RotateCcw">Check again</IconLabel>
          </Button>
        </div>
      )}
    </>
  );
}
