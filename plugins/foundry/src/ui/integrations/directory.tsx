import { useState } from "react";
import { providerFor } from "../../core/sources";
import { listedCatalog, type CatalogEntry } from "../../core/catalog";
import type { Project } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { StatusBadge } from "../shared/status-badge";
import { plural } from "../shared/text";
import { SourceIcon } from "../triggers/source";
import { originNoun } from "../webhooks/kinds";
import { states, type Access, type ConnectionState } from "./access";
import { integrations, integrationFor, type Integration } from "./registry";
import { TasksIntegration } from "./tasks";
import { WebhookIntegration } from "./webhooks";

export function ConnectionBadge({ state, template = false }: { state: ConnectionState; template?: boolean }) {
  const { label, tone, icon } = states[state];
  return <StatusBadge label={template && state === "available" ? "Setup required" : label} tone={tone} icon={icon} />;
}

function resources(item: Integration, access: Access) {
  if (item.type === "bb.task.changed")
    return access.trackers.data?.length ? plural(access.trackers.data.length, "tracker") : "Task automation";
  const count = access.providers.get(providerFor(item.type))?.resources.size;
  const { one, many } = originNoun(item.type);
  return count ? plural(count, one, many) : many.charAt(0).toUpperCase() + many.slice(1);
}

export function Directory({
  access,
  onOpen,
  choosing = false,
}: {
  choosing?: boolean;
  access: Access;
  onOpen: (item: Integration) => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const terms = search.trim().toLowerCase().split(/\s+/);
  const matches = integrations.filter(
    (item) =>
      terms.every((term) => item.search.includes(term)) &&
      (!access.projectId || !filter || access.status(item.id) === filter),
  );
  return (
    <>
      <div className="trg-catalog-tools">
        <input
          type="search"
          aria-label="Search integrations"
          placeholder="Search integrations…"
          maxLength={128}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {access.projectId && (
          <select aria-label="Connection status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(states)
              .filter(([key]) => key !== "checking" && key !== "unscoped")
              .map(([key, state]) => (
                <option key={key} value={key}>
                  {state.label}
                </option>
              ))}
          </select>
        )}
      </div>
      {matches.length ? (
        <ul className="trg-catalog-grid" aria-label="Integrations">
          {matches.map((item) => {
            const state = access.status(item.id);
            const action = choosing ? "Choose" : states[state].action;
            return (
              <li key={item.id} className="trg-card">
                <div className="trg-card-head">
                  <span className="trg-card-icon">
                    <SourceIcon type={item.type} />
                  </span>
                  <ConnectionBadge state={state} />
                </div>
                <h3>{item.name}</h3>
                <p className="trg-muted">{item.summary}</p>
                <div className="trg-integration-line">
                  <span className="trg-muted">{resources(item, access)}</span>
                  <Button
                    className="trg-open-integration"
                    data-integration={item.id}
                    aria-label={action + " " + item.name}
                    onClick={() => onOpen(item)}
                  >
                    {action}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="trg-catalog-empty">
          <p role="status">No integrations match these filters.</p>
          <Button
            onClick={() => {
              setSearch("");
              setFilter("");
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
      <p className="trg-muted trg-catalog-note">
        Schedules and BB threads are built in. Choose them directly in a new trigger.
      </p>
    </>
  );
}

export function IntegrationDetail({
  item,
  access,
  project,
  projects,
  onUse,
}: {
  item: Integration;
  access: Access;
  project: Project | undefined;
  projects: Project[];
  onUse: (template: CatalogEntry) => void;
}) {
  const templates = listedCatalog.filter((template) => integrationFor(template.type) === item.id);
  return (
    <section className="trg-integration-detail">
      <div className="trg-actions">
        <span className="trg-card-icon">
          <SourceIcon type={item.type} />
        </span>
        <h2>{item.name}</h2>
        <ConnectionBadge state={access.status(item.id)} />
      </div>
      <p className="trg-muted">{item.summary}</p>
      {!project ? (
        <p>Select a BB project to configure this integration.</p>
      ) : item.type === "bb.task.changed" ? (
        <TasksIntegration trackers={access.trackers} />
      ) : (
        <WebhookIntegration
          type={item.type}
          connect={item.connect}
          project={project}
          projects={projects}
          access={access}
        />
      )}
      <h3>Supported events</h3>
      <ul className="trg-stack">
        {item.sources.map((source) => (
          <li className="trg-integration-line" key={source.type}>
            {source.title}
            {project && item.id !== "tasks" && <ConnectionBadge state={access.status(item.id, source.type)} />}
          </li>
        ))}
      </ul>
      {templates.length > 0 && (
        <>
          <h3>Related templates</h3>
          <ul className="trg-stack">
            {templates.map((template) => (
              <li className="trg-integration-line" key={template.id}>
                <span>{template.title}</span>
                <Button aria-label={"Use template — " + template.title} onClick={() => onUse(template)}>
                  Use template
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
