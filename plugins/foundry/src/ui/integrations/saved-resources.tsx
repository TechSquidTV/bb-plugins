import { Disclosure } from "../shared/disclosure";
import { useId, useState, type FormEvent } from "react";
import { managementContract } from "../../management-contract";
import { resourceConfig } from "../../core/resources";
import { Button } from "bb-plugins-ui";
import { Failure } from "../shared/failure";
import { IconLabel } from "../shared/icon";
import { IdField } from "../webhooks/resource-fields";
import { withArticle, idsOf, kinds, sameResource, type Resource, type WebhookType } from "../webhooks/kinds";
import { useResourceChanges, type useResources } from "../webhooks/resources";
import { QueryStatus } from "../shared/query-status";
import { useDraftChanges } from "../triggers/draft-navigation";

const labelSchema = managementContract["resources.save"].input.shape.label;
function SavedResource({ item, type, projectId }: { item: Resource; type: WebhookType; projectId: string }) {
  const kind = kinds[type];
  const { save, remove } = useResourceChanges(projectId, type);
  const pending = save.isPending || remove.isPending;
  const error = save.error ?? remove.error;
  return (
    <li className="trg-saved-item">
      <span className="trg-saved-text">
        <span>{item.label}</span>
        <span className="trg-muted">
          <code>{idsOf(kind, item.config)}</code>
          {item.id ? "" : " (used by a trigger)"}
        </span>
      </span>
      {item.id ? (
        <Button
          tone="ghost"
          disabled={pending}
          aria-label={`Remove ${item.label}`}
          onClick={() => {
            if (item.id) remove.mutate(item.id);
          }}
        >
          <IconLabel name="Trash2">Remove</IconLabel>
        </Button>
      ) : (
        <Button
          tone="ghost"
          disabled={pending}
          aria-label={`Save ${item.label}`}
          onClick={() => save.mutate({ label: item.label, config: item.config })}
        >
          <IconLabel name="Pin">Save</IconLabel>
        </Button>
      )}
      {error && (
        <div className="trg-saved-error">
          <Failure error={error} fallback={`Could not update this ${kind.noun}.`} />
        </div>
      )}
    </li>
  );
}

function AddResource({
  type,
  projectId,
  saved,
  onDone,
}: {
  type: WebhookType;
  projectId: string;
  saved: readonly Resource[];
  onDone: (label: string) => void;
}) {
  const id = useId();
  const kind = kinds[type];
  const { save } = useResourceChanges(projectId, type);
  const [label, setLabel] = useState("");
  const [config, setConfig] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const duplicate = saved.find((item) => sameResource(item, kind, config));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const fields = new Set<string>();
    const name = labelSchema.safeParse(label);
    if (!name.success) fields.add("label");
    const ids = resourceConfig(type).safeParse(config);
    if (!ids.success) for (const issue of ids.error.issues) fields.add(String(issue.path[0]));
    setInvalid(fields);
    if (fields.size || duplicate || !name.success || !ids.success) return;
    save.mutate({ label: name.data, config: ids.data }, { onSuccess: () => onDone(name.data) });
  };

  return (
    <form className="trg-saved-form" onSubmit={submit} noValidate aria-label={`Save ${withArticle(kind.noun)}`}>
      <fieldset className="trg-stack" disabled={save.isPending}>
        <div className="trg-webhook-row">
          <div className="trg-webhook-field">
            <label htmlFor={`${id}-label`}>Name</label>
            <input
              id={`${id}-label`}
              value={label}
              maxLength={labelSchema.maxLength ?? undefined}
              autoComplete="off"
              aria-invalid={invalid.has("label")}
              aria-describedby={`${id}-label-hint`}
              onChange={(event) => setLabel(event.target.value)}
            />
            <p id={`${id}-label-hint`} className={invalid.has("label") ? "trg-error" : "trg-muted"}>
              {invalid.has("label")
                ? "Enter a name of up to 80 characters."
                : type === "github.issue"
                  ? "Use owner/repo to find it by pasting a GitHub link."
                  : "Shown in the trigger form."}
            </p>
          </div>
          {kind.ids.map((field) => (
            <IdField
              key={field.name}
              field={field}
              value={config[field.name] ?? ""}
              invalid={invalid.has(field.name)}
              onChange={(value) => setConfig({ ...config, [field.name]: value })}
            />
          ))}
        </div>
        {duplicate && (
          <p className="trg-error" role="alert">
            Already saved as {duplicate.label}.
          </p>
        )}
        {save.error && <Failure error={save.error} fallback={`Could not save this ${kind.noun}.`} />}
        <div className="trg-actions">
          <Button type="submit" tone="primary">
            Save {kind.noun}
          </Button>
          <Button onClick={() => onDone("")}>Cancel</Button>
        </div>
      </fieldset>
    </form>
  );
}

export function SavedResources({
  type,
  projectId,
  projectName,
  resources,
}: {
  type: WebhookType;
  projectId: string;
  projectName: string;
  resources: ReturnType<typeof useResources>;
}) {
  const kind = kinds[type];

  const [adding, setAdding] = useState(false);
  useDraftChanges(adding);
  const [message, announce] = useState("");
  const items = resources.data?.items ?? [];
  const saved = items.filter((item) => item.id);
  // Trigger-derived suggestions that are not saved yet can be saved with one click.
  const derived = items.filter((item) => !item.id && !saved.some((other) => sameResource(other, kind, item.config)));
  return (
    <Disclosure
      className="trg-settings-details trg-saved"
      label={
        <>
          Saved {kind.plural} {resources.data && <span className="trg-muted">({saved.length})</span>}
        </>
      }
    >
      <div className="trg-stack">
        <div role="status" className="trg-sr">
          {message}
        </div>
        <p className="trg-muted">
          {type === "sentry.issue"
            ? `Names for Sentry projects connected to ${projectName}. Connecting a project names it after its slug.`
            : `IDs for ${projectName}. Trigger forms in this project suggest them.`}{" "}
          Editing this list never changes existing triggers.
        </p>
        <QueryStatus query={resources} loading="Checking…" fallback={`Could not load saved ${kind.plural}.`} />
        {resources.data &&
          (saved.length + derived.length ? (
            <ul className="trg-saved-list" aria-label={`Saved ${kind.plural}`}>
              {[...saved, ...derived].map((item) => (
                <SavedResource
                  key={item.id ?? "t:" + idsOf(kind, item.config)}
                  item={item}
                  type={type}
                  projectId={projectId}
                />
              ))}
            </ul>
          ) : (
            <p className="trg-muted">No {kind.plural} yet.</p>
          ))}
        {type === "sentry.issue" ? null : adding ? (
          <AddResource
            type={type}
            projectId={projectId}
            saved={saved}
            onDone={(label) => {
              setAdding(false);
              if (label) announce(`Saved ${label}.`);
            }}
          />
        ) : (
          <div>
            <Button
              onClick={() => {
                announce("");
                setAdding(true);
              }}
            >
              <IconLabel name="Plus">Add {kind.noun}</IconLabel>
            </Button>
          </div>
        )}
      </div>
    </Disclosure>
  );
}
