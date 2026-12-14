import { Disclosure } from "../shared/disclosure";
import { useId, useState, type ClipboardEvent } from "react";
import { eventNameLimit, providerFor } from "../../core/sources";
import type { FormValues } from "../triggers/source";
import { Button } from "bb-plugins-ui";
import { useCopy } from "../shared/copy";
import { Failure } from "../shared/failure";
import { IconLabel } from "../shared/icon";
import { Picker, type Choice } from "../shared/picker";
import { QueryStatus } from "../shared/query-status";
import { idsOf, kinds, sameResource, validId, withArticle, type Field, type Kind, type WebhookType } from "./kinds";
import { savedRepository, useDiscovery, useResourceChanges, useResources } from "./resources";
import "./webhooks.css";

const manualValue = "manual";
const savedPrefix = "saved:";
const savedValue = (index: number) => savedPrefix + index;
const typedValue = "typed:";

export type FieldProps = {
  type: WebhookType;
  values: FormValues;
  onChange: (values: FormValues) => void;
  invalid: ReadonlySet<string>;
  disabled: boolean;
};

/**
 * The IDs of one external resource: a saved one, the project's own repository or typed IDs. Used
 * where a webhook is given access to a resource. Sentry projects are connected by SentryConnect instead.
 */
export function ResourceFields({
  type,
  values,
  onChange,
  invalid,
  disabled,
  projectId,
}: FieldProps & { projectId: string }) {
  const id = useId();
  const kind = kinds[type];
  const github = providerFor(type) === "github";
  const resources = useResources(projectId, type);
  const items = resources.data?.items ?? [];
  const selected = items.findIndex((item) => sameResource(item, kind, values));
  const hasIds = kind.ids.some(({ name }) => (values[name] ?? "") !== "");
  const [manual, setManual] = useState(false);
  // The picker appears only when there is something to pick.
  const loading = Boolean(projectId) && resources.isLoading;
  const pickable = Boolean(projectId) && resources.isSuccess && items.length > 0;
  const showManual = pickable ? manual || (selected < 0 && hasIds) : !loading || hasIds;
  const resourceInvalid = kind.ids.some(({ name }) => invalid.has(name));
  // The project's own GitHub repository, read from its git remote. A suggestion only.
  const discovery = useDiscovery(projectId, github);
  const repository = github && resources.isFetched ? (discovery.data?.githubRepository ?? null) : null;
  const confirmed = repository ? savedRepository(items, repository) : undefined;
  const offered = confirmed && !hasIds && !manual ? confirmed : undefined;
  const only = items.length === 1 && !hasIds && !manual && !offered ? items[0] : undefined;
  const complete = kind.ids.every(({ name }) => validId(type, name, values[name] ?? ""));
  const alreadySaved = items.some((item) => item.id !== undefined && sameResource(item, kind, values));
  const saveLabel = github && repository && !confirmed ? repository : undefined;
  const saveAs = saveLabel && complete && !alreadySaved && selected < 0 ? saveLabel : undefined;

  const apply = (config: Record<string, string>) => {
    const next = { ...values };
    for (const { name } of kind.ids) next[name] = config[name] ?? "";
    onChange(next);
  };
  const pick = (value: string) => {
    if (value === manualValue) {
      setManual(true);
      return;
    }
    setManual(false);
    if (value.startsWith(typedValue)) {
      apply({ [kind.ids[0]?.name ?? ""]: value.slice(typedValue.length) });
      return;
    }
    const item = items[Number(value.slice(savedPrefix.length))];
    if (item) apply(item.config);
  };

  // A single-ID resource can be typed or pasted straight into the picker.
  const single = kind.ids.length === 1 ? kind.ids[0] : undefined;
  function normalizeQuery(text: string) {
    if (github) {
      const fullName = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)(?:[/?#]|$)/i.exec(text.trim())?.[1];
      if (fullName) return fullName;
    }
    for (const field of kind.ids) {
      const id = field.extract(text);
      if (id) return id;
    }
    return text;
  }
  const typed = (query: string): Choice | null => {
    if (!single) return null;
    return validId(type, single.name, query)
      ? { value: typedValue + query, label: `Use ${single.label} ${query}`, note: `A ${kind.noun} not saved yet` }
      : null;
  };
  const choices: Choice[] = [
    ...items.map((item, index) => ({
      value: savedValue(index),
      label: item.label,
      aliases: kind.ids.map(({ name }) => item.config[name] ?? ""),
      note: `${idsOf(kind, item.config)}${item.id ? "" : " (used by a trigger)"}`,
    })),
    { value: manualValue, label: "Enter IDs manually", note: `For ${withArticle(kind.noun)} that is not listed` },
  ];
  const pickerValue = selected >= 0 ? savedValue(selected) : showManual ? manualValue : "";

  return (
    <fieldset className="trg-stack trg-resource-fields" disabled={disabled}>
      {pickable || loading ? (
        <div className="trg-webhook-field">
          <label htmlFor={`${id}-resource`}>{kind.resource}</label>
          <Picker
            id={`${id}-resource`}
            listLabel={`Saved ${kind.plural}`}
            choices={choices}
            value={pickerValue}
            onChange={pick}
            invalid={resourceInvalid && !showManual}
            disabled={disabled}
            placeholder={loading ? `Loading saved ${kind.plural}…` : `Search saved ${kind.plural}`}
            status={loading ? `Loading saved ${kind.plural}…` : undefined}
            normalizeQuery={normalizeQuery}
            custom={single ? typed : undefined}
          />
          {resourceInvalid && !showManual && <p className="trg-error">Choose a {kind.noun} or enter its ID.</p>}
        </div>
      ) : null}
      {offered && repository && (
        <div className="trg-webhook-suggest" role="note" aria-label="Project repository">
          <span>
            This project’s repository: <strong>{repository}</strong>{" "}
            <span className="trg-muted">{idsOf(kind, offered.config)}</span>
          </span>
          <Button onClick={() => apply(offered.config)}>Use {kind.noun}</Button>
        </div>
      )}
      {repository && !confirmed && selected < 0 && (
        <div className="trg-webhook-suggest trg-webhook-guide" role="note" aria-label="Project repository">
          <p>
            This project’s repository is <strong>{repository}</strong>. Foundry does not contact GitHub, so it cannot
            look up the numeric ID. Run this command, enter the ID and save it for next time.
          </p>
          <CopyCommand command={`gh api repos/${repository} --jq .id`} />
          {!showManual && <Button onClick={() => setManual(true)}>Enter its ID</Button>}
        </div>
      )}
      {only && (
        <div className="trg-webhook-suggest" role="note">
          <span>
            Suggested: <strong>{only.label}</strong> <span className="trg-muted">{idsOf(kind, only.config)}</span>
          </span>
          <Button onClick={() => apply(only.config)}>Use {kind.noun}</Button>
        </div>
      )}
      <QueryStatus query={resources} fallback={`Could not load saved ${kind.plural}. Enter IDs instead.`} />
      {showManual && (
        <div className="trg-webhook-row">
          {kind.ids.map((field) => (
            <IdField
              key={field.name}
              field={field}
              value={values[field.name] ?? ""}
              invalid={invalid.has(field.name)}
              onChange={(value) => onChange({ ...values, [field.name]: value })}
            />
          ))}
        </div>
      )}
      {saveAs && <SaveResource projectId={projectId} type={type} kind={kind} label={saveAs} values={values} />}
      {kind.help.length > 0 && (
        <Disclosure className="trg-webhook-help" label="Where to find IDs">
          <ul>
            {kind.help.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Disclosure>
      )}
    </fieldset>
  );
}

export function IdField({
  field,
  value,
  invalid,
  onChange,
}: {
  field: Field;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const found = field.extract(event.clipboardData.getData("text/plain"));
    if (!found) return;
    event.preventDefault();
    onChange(found);
  };
  return (
    <div className="trg-webhook-field">
      <label htmlFor={id}>{field.label}</label>
      <input
        id={id}
        name={field.name}
        value={value}
        inputMode={field.inputMode}
        autoComplete="off"
        spellCheck={false}
        maxLength={field.name === "eventName" ? eventNameLimit : field.inputMode === "numeric" ? 32 : 36}
        aria-invalid={invalid}
        aria-describedby={`${id}-hint`}
        onPaste={paste}
        onChange={(event) => onChange(event.target.value.trim())}
      />
      <p id={`${id}-hint`} className={invalid ? "trg-error" : "trg-muted"}>
        {invalid ? field.error : field.hint}
      </p>
    </div>
  );
}

function CopyCommand({ command }: { command: string }) {
  const { status, copy } = useCopy();
  return (
    <div className="trg-webhook-command">
      <code>{command}</code>
      <Button
        tone="ghost"
        aria-label="Copy lookup command"
        onClick={() => {
          void copy(command, { copied: "Command copied.", failed: "Could not copy the command. Select it instead." });
        }}
      >
        <IconLabel name="Copy">Copy</IconLabel>
      </Button>
      <span className="trg-sr" role="status">
        {status}
      </span>
    </div>
  );
}

/** Explicit first-time setup: names the entered IDs so the picker can suggest them next time. */
function SaveResource({
  projectId,
  type,
  kind,
  label,
  values,
}: {
  projectId: string;
  type: WebhookType;
  kind: Kind;
  label: string;
  values: FormValues;
}) {
  const { save } = useResourceChanges(projectId, type);
  const config = Object.fromEntries(kind.ids.map(({ name }) => [name, values[name] ?? ""]));
  return (
    <div className="trg-webhook-suggest" role="note" aria-label={`Save ${kind.noun}`}>
      <span>
        Save these IDs as <strong>{label}</strong> for this project.
      </span>
      <Button
        disabled={save.isPending}
        onClick={() => {
          save.mutate({ label, config });
        }}
      >
        {save.isPending ? "Saving…" : `Save ${kind.noun}`}
      </Button>
      {save.error && (
        <Failure error={save.error} fallback={`Could not save the ${kind.noun}. The IDs are still in the form.`} />
      )}
    </div>
  );
}
