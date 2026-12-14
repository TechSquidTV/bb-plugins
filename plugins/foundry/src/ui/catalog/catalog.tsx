import { useState } from "react";
import { listedCatalog, searchCatalog, suggestsAgent, taskStatusLabel, type CatalogEntry } from "../../core/catalog";
import { sourceOf, rankedSources, type EventType } from "../../core/sources";
import { Button } from "bb-plugins-ui";
import { optionLabel, SourceIcon } from "../triggers/source";
import type { Access } from "../integrations/access";
import { integrationFor, integrations } from "../integrations/registry";
import { ConnectionBadge } from "../integrations/directory";
import "./catalog.css";

/** Lead with a diverse set of high-value templates. */
const lead: readonly string[] = ["issue-triage", "sentry-created", "weekly-maintenance"];

const sourceOrder = new Map<EventType, number>(rankedSources.map(({ type }, index) => [type, index]));

function familyOf(type: EventType) {
  return integrationFor(type) ?? (type === "cron.tick" ? "clock" : "bb");
}
const families = [...integrations, { id: "clock", name: "Schedule" }, { id: "bb", name: "BB threads" }].filter((item) =>
  listedCatalog.some((entry) => familyOf(entry.type) === item.id),
);

function rankEntry(entry: CatalogEntry) {
  const leadIndex = lead.indexOf(entry.id);
  if (leadIndex !== -1) return leadIndex;
  return lead.length + (sourceOrder.get(entry.type) ?? rankedSources.length);
}

function eventLabel({ type, defaults }: CatalogEntry) {
  const { title } = sourceOf(type);
  if (type === "bb.task.changed") {
    if (defaults["change"] === "created") return "Task created";
    if (defaults["status"]) return "Task moved to " + optionLabel(defaults["status"]);
  }
  if (defaults["action"]) return title + " " + optionLabel(defaults["action"]).toLowerCase();
  if (defaults["scope"]) return optionLabel(defaults["scope"]) + " " + title.toLowerCase();
  return title;
}

/** The whole card opens the template draft. Its badge describes event access in the chosen project. */
type CatalogProps = { onUse: (entry: CatalogEntry) => void; access?: Access | undefined };
function Card({ entry, onUse, access }: CatalogProps & { entry: CatalogEntry }) {
  const id = integrationFor(entry.type);
  return (
    <li className="trg-card">
      <div className="trg-card-head">
        <span className="trg-card-icon">
          <SourceIcon type={entry.type} />
        </span>
        {id &&
          access?.projectId &&
          (id === "tasks" ? (
            <span className="trg-muted">Requires publisher</span>
          ) : (
            <ConnectionBadge state={access.status(id, entry.type)} template />
          ))}
        <button
          type="button"
          className="trg-card-use"
          data-entry={entry.id}
          data-template-id={entry.id}
          aria-label={"Use template — " + entry.title}
          onClick={() => onUse(entry)}
        />
      </div>
      <h3>{entry.title}</h3>
      <p className="trg-muted">{entry.summary}</p>
      <ol className="trg-flow" aria-label="Event to task">
        <li>{eventLabel(entry)}</li>
        <li>{taskStatusLabel[entry.taskStatus ?? "backlog"] + " task"}</li>
        {suggestsAgent(entry) && <li>Run with agent</li>}
      </ol>
    </li>
  );
}

export function Catalog({ onUse, access }: CatalogProps) {
  const [search, setSearch] = useState("");
  const [family, setFamily] = useState("");
  const entries = searchCatalog(search)
    .filter((entry) => family === "" || familyOf(entry.type) === family)
    .sort((a, b) => rankEntry(a) - rankEntry(b));

  return (
    <>
      <div className="trg-catalog-tools">
        <input
          type="search"
          aria-label="Search templates"
          placeholder="Search templates…"
          maxLength={128}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select aria-label="Filter by source" value={family} onChange={(event) => setFamily(event.target.value)}>
          <option value="">All sources</option>
          {families.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {entries.length === 0 ? (
        <div className="trg-catalog-empty">
          <p className="trg-muted" role="status">
            No templates match these filters.
          </p>
          <Button
            onClick={() => {
              setSearch("");
              setFamily("");
            }}
          >
            Clear filters
          </Button>
        </div>
      ) : (
        <ul className="trg-catalog-grid" aria-label="Trigger templates">
          {entries.map((entry) => (
            <Card key={entry.id} entry={entry} access={access} onUse={onUse} />
          ))}
        </ul>
      )}
      <p className="trg-catalog-note trg-muted">
        Each template opens as a disabled draft to review before you enable it.
      </p>
    </>
  );
}
