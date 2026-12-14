import { eventNameLimit, mappedLimit, type EventType } from "../../../core/sources";
import type { CustomMapping } from "../../../core/webhooks";
import { WatchedTask } from "../../tasks/watched-task";
import { ProviderSelect } from "../provider-select";
import { fieldOptions, optionLabel } from "../source";

/**
 * One condition of a BB or custom source: a provider, a watched task, a mapped custom field or
 * a choice among the field's values.
 */
export function ConditionField({
  type,
  field,
  label,
  id,
  value,
  onChange,
  invalid,
  disabled,
  projectId,
  watchTracker,
  onWatchTracker,
  mapping,
}: {
  type: EventType;
  field: string;
  label: string;
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
  disabled: boolean;
  projectId: string;
  watchTracker: string;
  onWatchTracker: (trackerId: string) => void;
  /** The chosen custom webhook's mapping, when there is one. */
  mapping: CustomMapping | undefined;
}) {
  if (field === "providerId")
    return (
      <div className="trg-stack trg-wide">
        <label htmlFor={id}>Provider</label>
        <ProviderSelect id={id} value={value} onChange={onChange} invalid={invalid} disabled={disabled} />
      </div>
    );
  if (field === "taskId")
    return (
      <WatchedTask
        trackerId={watchTracker}
        setTracker={onWatchTracker}
        key={projectId}
        projectId={projectId}
        taskId={value}
        onChange={onChange}
        disabled={disabled}
      />
    );
  // The event name comes from the connected event chosen above.
  if (type === "custom.webhook" && field === "eventName") return null;
  if (type === "custom.webhook") {
    const unmappedField = Boolean(mapping && !Object.hasOwn(mapping, field));
    if (unmappedField && !value) return null;
    const problem = unmappedField
      ? `This webhook does not map ${label.toLowerCase()}. Clear it or choose another webhook.`
      : invalid
        ? `Enter up to ${mappedLimit} printable characters.`
        : "";
    return (
      <div className="trg-stack">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          value={value}
          maxLength={field === "eventName" ? eventNameLimit : mappedLimit}
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? `${id}-error` : undefined}
          placeholder={field === "eventName" ? "deployment.finished" : "Any"}
          onChange={(event) => onChange(event.target.value)}
        />
        {problem && (
          <p id={`${id}-error`} className="trg-error">
            {problem}
          </p>
        )}
      </div>
    );
  }
  const options = fieldOptions(type, field);
  return (
    <label>
      {label}
      <select id={id} value={value} aria-invalid={invalid} onChange={(event) => onChange(event.target.value)}>
        <option value="">Any</option>
        {options?.map((option) => (
          <option key={option} value={option}>
            {optionLabel(option)}
          </option>
        ))}
      </select>
    </label>
  );
}
