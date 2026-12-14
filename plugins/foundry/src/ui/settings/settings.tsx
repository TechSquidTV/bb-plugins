import { FactoryControl } from "../workers/factory-settings";
import { Disclosure } from "../shared/disclosure";
import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { eventFields, rankedSources } from "../../core/sources";
import { retention } from "../../core/retention";
import type { managementContract } from "../../management-contract";
import { useHealth } from "../webhooks/health";
import { plural } from "../shared/text";
import { draftProject } from "../shared/settings-handoff";
import { StatusBadge } from "../shared/status-badge";
import { Button } from "bb-plugins-ui";
import { Confirm } from "../shared/dialog";

import { queries, statusKey, useRealtimeRefresh, useStatus } from "../data/queries";
import { integrationsPath, panelPath } from "../data/routes";
import { SettingsRow, SettingsSection } from "../shared/settings-rows";
import { QueryStatus } from "../shared/query-status";
import "./settings.css";

const pauseDescription =
  "Pausing suspends plugin reads and records skips for matching events. It cancels unsent task actions. Work already sent to Tasks may continue. Skips do not replay. Older unread matches may remain available when you resume.";

export function Settings() {
  const rpc = useRpc<typeof managementContract>();
  const navigate = useBbNavigate();
  const status = useStatus();
  const health = useHealth();
  const [requested, setRequested] = useState<boolean | null>(null);
  const [message, announce] = useState("");
  useRealtimeRefresh();
  const change = useMutation(
    {
      mutationFn: (paused: boolean) => rpc.call("manage.pause", { paused }),
      onSuccess: (value) => {
        queries.setQueryData(statusKey, value);
        void queries.invalidateQueries({ queryKey: ["project"] });
      },
    },
    queries,
  );
  const action = (paused: boolean) => (paused ? "Pause all projects" : "Resume all projects");
  const count = new Intl.NumberFormat();

  return (
    <div className="bbui trg-settings">
      <div role="status" className="trg-sr">
        {message}
      </div>
      <SettingsSection title="Workers">
        <SettingsRow label="Project factory" description="Manage the primary worker, repository link and exports.">
          <FactoryControl />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Integrations">
        <SettingsRow
          label="Connections and project access"
          description={
            health.error
              ? "Connection status unavailable."
              : health.data
                ? plural(health.data.filter((h) => h.enabled).length, "enabled webhook") + " across all projects."
                : "Checking connections…"
          }
        >
          <Button onClick={() => navigate.toPluginPanel(panelPath, { subPath: integrationsPath(draftProject()) })}>
            Manage integrations
          </Button>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Recording">
        <SettingsRow label="Global recording state" description={pauseDescription}>
          {status.data ? (
            <div className="trg-actions">
              <StatusBadge
                {...(status.data.paused
                  ? { label: "Paused", icon: "Pause", tone: "attention" }
                  : { label: "Running", icon: "CircleCheck", tone: "ready" })}
              />
              <Button
                onClick={() => {
                  change.reset();
                  setRequested(!status.data.paused);
                }}
                disabled={status.isFetching}
              >
                {action(!status.data.paused)}
              </Button>
            </div>
          ) : status.isPending ? (
            <span role="status">Loading state…</span>
          ) : null}
        </SettingsRow>
        <QueryStatus query={status} fallback="Could not load the global state." />
      </SettingsSection>
      <SettingsSection title="Data and access">
        <SettingsRow
          label="Retention"
          description={`Up to ${retention.historyDays} days, ${count.format(retention.eventPayloads)} event payloads and ${count.format(retention.decisions)} decisions across all projects. Occurrence identifiers are kept ${retention.deduplicationDays} days for deduplication.`}
        />
        <SettingsRow
          label="Excluded content"
          description="Thread titles, prompts, responses, environment paths, transcripts, issue text and raw webhook bodies are never stored."
        />
        <div className="trg-settings-row">
          <Disclosure className="trg-settings-details" label="Recorded fields">
            <div className="trg-stack">
              <p className="trg-muted">
                All events include IDs, type, schema version and time. The subject is a thread, issue, task or schedule
                ID. Decisions keep the trigger ID, revision, match or skip reason, firing ID when present and duplicate
                count.
              </p>
              <dl className="trg-facts">
                {rankedSources.map(({ type, title }) => [
                  <dt key={type + ":t"}>{title}</dt>,
                  <dd key={type + ":d"} className="trg-field-list">
                    {eventFields(type).map((field) => (
                      <code key={field}>{field}</code>
                    ))}
                  </dd>,
                ])}
              </dl>
            </div>
          </Disclosure>
        </div>
        <SettingsRow
          label="Tasks access"
          description="Task plans store the chosen tracker, reference, title and instructions. Tasks receives rendered text, including selected variables and any optional event details. Starting an agent requires separate approval."
        />
        <SettingsRow
          label="Plugin access"
          description="A grant lets an installed plugin read future firing metadata for one trigger revision. The recipient may keep copies it already read."
        >
          <Button onClick={() => navigate.toPluginPanel(panelPath)}>Manage subscribers in Foundry</Button>
        </SettingsRow>
      </SettingsSection>
      {requested !== null && (
        <Confirm
          title={action(requested) + "?"}
          label={action(requested)}
          pending={change.isPending}
          error={change.error}
          onClose={() => setRequested(null)}
          onConfirm={() =>
            change.mutate(requested, {
              onSuccess: ({ paused }) => {
                announce(paused ? "Foundry paused across all projects." : "Foundry resumed across all projects.");
                setRequested(null);
              },
            })
          }
        >
          <p>
            {requested
              ? pauseDescription
              : "New matching events and plugin reads will resume. Older unread matches may still be available."}
          </p>
        </Confirm>
      )}
    </div>
  );
}
