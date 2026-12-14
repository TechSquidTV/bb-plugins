import { providerFor } from "../../core/sources";
import type { Project } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { ProjectSelect } from "../shared/project-select";
import { idsOf, kinds, type WebhookType } from "./kinds";
import { IdField } from "./resource-fields";
import "./webhooks.css";

export type ScopeRow = { key: number; projectId: string; type: WebhookType; config: Record<string, string> };
// Stable row identity keeps each row's picker state attached to its row when another row is removed.
let lastRowKey = 0;
export function scopeRow(row: Omit<ScopeRow, "key">): ScopeRow {
  return { ...row, key: ++lastRowKey };
}

/** The projects and resources a webhook may deliver for, one row each. */
export function ScopeRows({
  type,
  rows,
  onChange,
  projects,
  projectId,
  invalid,
}: {
  type: WebhookType;
  rows: ScopeRow[];
  onChange: (rows: ScopeRow[]) => void;
  projects: Project[];
  projectId: string;
  /** Invalid ID field names per row key. */
  invalid: ReadonlyMap<number, ReadonlySet<string>>;
}) {
  const kind = kinds[type];
  // Sentry access comes from Connect, which asks Sentry for the IDs. Here it can only be removed.
  if (type === "sentry.issue")
    return (
      <>
        <ul className="trg-scope-list" aria-label="Allowed Sentry projects">
          {rows.map((row) => (
            <li key={row.key}>
              <span>
                {projects.find((project) => project.id === row.projectId)?.name ?? row.projectId}{" "}
                <code>{idsOf(kind, row.config)}</code>
              </span>
              {rows.length > 1 && (
                <Button
                  aria-label={`Remove access to Sentry project ${row.config["sentryProjectId"] ?? ""}`}
                  onClick={() => onChange(rows.filter((r) => r !== row))}
                >
                  Remove access
                </Button>
              )}
            </li>
          ))}
        </ul>
        <p className="trg-muted">To add a project, choose Connect a Sentry project.</p>
      </>
    );
  return (
    <>
      {rows.map((row) => (
        <div className="trg-stack" key={row.key}>
          <label>
            Allowed BB project
            <ProjectSelect
              projects={projects}
              value={row.projectId}
              onChange={(id) => onChange(rows.map((r) => (r === row ? { ...r, projectId: id, config: {} } : r)))}
            />
          </label>
          {providerFor(type) === "github" && (
            <label>
              GitHub events
              <select
                value={row.type}
                onChange={(event) => {
                  const selected = event.target.value;
                  if (selected === "github.issue" || selected === "github.pull_request")
                    onChange(rows.map((r) => (r === row ? { ...r, type: selected } : r)));
                }}
              >
                <option value="github.issue">Issues</option>
                <option value="github.pull_request">Pull requests</option>
              </select>
            </label>
          )}
          {kind.ids.map((field) => (
            <IdField
              key={field.name}
              field={field}
              value={row.config[field.name] ?? ""}
              invalid={invalid.get(row.key)?.has(field.name) ?? false}
              onChange={(value) =>
                onChange(
                  rows.map((r) => (r === row ? { ...r, config: { ...r.config, [field.name]: value.trim() } } : r)),
                )
              }
            />
          ))}
          {rows.length > 1 && <Button onClick={() => onChange(rows.filter((r) => r !== row))}>Remove access</Button>}
        </div>
      ))}
      <Button
        disabled={rows.length >= 100}
        onClick={() => onChange([...rows, scopeRow({ projectId, type, config: {} })])}
      >
        Allow another {kind.noun}
        {providerFor(type) === "github" && " or event family"}
      </Button>
    </>
  );
}
