import { useId, useState } from "react";
import { Button } from "bb-plugins-ui";
import { IconLabel } from "../shared/icon";
import { kinds } from "./kinds";
import { IdField, type FieldProps } from "./resource-fields";
import "./webhooks.css";

/** Conditions on the event itself: the action, and optional extras such as the author. */
export function WebhookFilters({ type, values, onChange, invalid, disabled }: FieldProps) {
  const id = useId();
  const kind = kinds[type];
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const actionInvalid = invalid.has("action");
  const optional = kind.optional.filter(
    ({ name }) => added.has(name) || (values[name] ?? "") !== "" || invalid.has(name),
  );
  const addable = kind.optional.filter((field) => !optional.includes(field));

  return (
    <fieldset className="trg-stack trg-webhook-fields" disabled={disabled}>
      <legend>{kind.legend}</legend>
      <div className="trg-webhook-row">
        <div className="trg-webhook-field">
          <label htmlFor={`${id}-action`}>
            {type === "github.pull_request" ? "Pull request action" : "Issue action"}
          </label>
          <select
            id={`${id}-action`}
            name="action"
            required
            value={values["action"] ?? ""}
            aria-invalid={actionInvalid}
            aria-describedby={actionInvalid ? `${id}-action-error` : undefined}
            onChange={(event) => onChange({ ...values, action: event.target.value })}
          >
            <option value="" disabled>
              Select an action
            </option>
            {Object.entries(kind.actions).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {actionInvalid && (
            <p id={`${id}-action-error`} className="trg-error">
              Select an action.
            </p>
          )}
        </div>
        {optional.map((field) => (
          <div key={field.name} className="trg-webhook-condition">
            <IdField
              field={field}
              value={values[field.name] ?? ""}
              invalid={invalid.has(field.name)}
              onChange={(value) => onChange({ ...values, [field.name]: value })}
            />
            <Button
              tone="ghost"
              aria-label={`Remove condition: ${field.label}`}
              onClick={() => {
                setAdded((current) => new Set([...current].filter((name) => name !== field.name)));
                onChange({ ...values, [field.name]: "" });
              }}
            >
              <IconLabel name="X">Remove</IconLabel>
            </Button>
          </div>
        ))}
      </div>
      {addable.length > 0 && (
        <div className="trg-actions">
          {addable.map((field) => (
            <Button
              key={field.name}
              tone="ghost"
              onClick={() => setAdded((current) => new Set(current).add(field.name))}
            >
              <IconLabel name="Plus">Add condition</IconLabel>
              <span className="trg-muted">{field.label}</span>
            </Button>
          ))}
        </div>
      )}
    </fieldset>
  );
}
