import { useEffect, useId, useRef, useState } from "react";
import { sourceOf } from "../../core/sources";
import { Button } from "bb-plugins-ui";
import { Picker } from "../shared/picker";
import type { FormValues } from "../triggers/source";
import { days, defaultRecurrence, readPreset, writePreset, type Frequency, type Recurrence } from "./cron";
import { localZone, zoneChoices, zoneCount, zoneMatches, zoneOffset } from "./zones";
import "./schedule.css";

/** Monday first; values stay cron day numbers (Sunday is 0). */
const weekOrder = [1, 2, 3, 4, 5, 6, 0];
const repeats: { value: Frequency | "custom"; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" },
  { value: "custom", label: "Custom" },
];
const { fields, config } = sourceOf("cron.tick");

/**
 * The shared combobox over every IANA zone: type to filter by name or offset,
 * and an exact zone name commits directly. Enter never submits the form.
 */
function TimeZoneField({
  value,
  onChange,
  invalid,
  disabled,
}: {
  value: string;
  onChange: (zone: string) => void;
  invalid: boolean;
  disabled: boolean;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const panelId = `${id}-panel`;
  const [local] = useState(localZone);
  const input = useRef<HTMLInputElement>(null);
  // This device's zone is the default, so its search starts behind a disclosure.
  // Once the search shows, it stays, even when the device zone is chosen again.
  const [expanded, setExpanded] = useState(() => invalid || value !== local);
  const [focusSearch, setFocusSearch] = useState(false);
  const collapsed = !expanded && !invalid && value === local;
  useEffect(() => {
    if (!collapsed) setExpanded(true);
  }, [collapsed]);
  useEffect(() => {
    if (!focusSearch || collapsed) return;
    setFocusSearch(false);
    input.current?.focus();
  }, [focusSearch, collapsed]);

  if (collapsed)
    return (
      <div className="trg-schedule-time trg-zone-default" id={panelId}>
        <span className="trg-zone-label">{fields.timeZone.label}</span>
        <p className="trg-zone-current">
          <strong>{value}</strong>
          <span className="trg-zone-note">{["This device", zoneOffset(value)].filter(Boolean).join(", ")}</span>
        </p>
        <Button
          className="trg-zone-change"
          aria-expanded={false}
          aria-controls={panelId}
          disabled={disabled}
          onClick={() => {
            setExpanded(true);
            setFocusSearch(true);
          }}
        >
          Change time zone
        </Button>
      </div>
    );

  return (
    <div className="trg-schedule-time" id={panelId}>
      <label htmlFor={id}>{fields.timeZone.label}</label>
      <Picker
        id={id}
        name="timeZone"
        inputRef={input}
        describedBy={hintId}
        listLabel="Time zones"
        choices={zoneChoices(value, local)}
        value={value}
        onChange={onChange}
        placeholder="Search time zones"
        invalid={invalid}
        disabled={disabled}
        filter={zoneMatches}
        emptyText="No matching time zones."
        announce={zoneCount}
        openOnEnter
        commitExactMatch
      />
      <p id={hintId} className={invalid ? "trg-error" : "trg-sr"}>
        {invalid ? "Select a valid IANA time zone." : fields.timeZone.hint}
      </p>
    </div>
  );
}

export function ScheduleFields({
  values,
  onChange,
  invalid,
  disabled,
}: {
  values: FormValues;
  onChange: (values: FormValues) => void;
  invalid: Set<string>;
  disabled: boolean;
}) {
  const id = useId();
  const [showCustom, setShowCustom] = useState(false);
  const [emptyRecurrence, setEmptyRecurrence] = useState(defaultRecurrence);
  const cron = values["cron"] ?? "";
  const preset = cron === "" ? emptyRecurrence : readPreset(cron);
  const custom = showCustom || !preset;
  const repeat = custom ? "custom" : preset.frequency;
  const invalidCron = invalid.has("cron");
  const hintId = `${id}-cron-hint`;

  function changePreset(next: Recurrence) {
    // Daily and weekday expressions carry no day; remember the last weekly one.
    setEmptyRecurrence(
      next.frequency === "weekly"
        ? next
        : { ...next, day: preset?.frequency === "weekly" ? preset.day : emptyRecurrence.day },
    );
    onChange({ ...values, cron: writePreset(next) });
  }

  function changeRepeat(value: string) {
    const next = repeats.find((option) => option.value === value)?.value;
    if (!next) return;
    if (next === "custom") {
      setShowCustom(true);
      return;
    }
    setShowCustom(false);
    // Revealing the preset an expression already matches never rewrites it.
    if (!cron || next !== preset?.frequency) {
      const day = preset?.frequency === "weekly" ? preset.day : emptyRecurrence.day;
      changePreset({ ...(preset ?? defaultRecurrence), day, frequency: next });
    }
  }

  return (
    <fieldset className="trg-stack trg-schedule-fields" disabled={disabled}>
      <legend>Recurring schedule</legend>
      <fieldset className="trg-schedule-choices">
        <legend>Repeat</legend>
        <div className="trg-segmented" data-layout="grid">
          {repeats.map(({ value, label }) => (
            <label key={value} className="trg-segment">
              <input
                type="radio"
                name={`${id}-repeat`}
                value={value}
                checked={repeat === value}
                onChange={(event) => changeRepeat(event.target.value)}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {!custom && (
        <>
          {preset.frequency === "weekly" && (
            <fieldset className="trg-schedule-choices">
              <legend>Day of week</legend>
              <div className="trg-segmented trg-days" data-layout="grid">
                {weekOrder.map((day) => (
                  <label key={day} className="trg-segment">
                    <input
                      type="radio"
                      name={`${id}-day`}
                      value={day}
                      checked={preset.day === day}
                      aria-label={days[day]}
                      onChange={() => changePreset({ ...preset, day })}
                    />
                    <span aria-hidden>{days[day]?.slice(0, 3)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </>
      )}
      <div className="trg-clock-fields">
        {!custom && (
          <label className="trg-schedule-time" htmlFor={`${id}-time`}>
            Time of day
            <input
              id={`${id}-time`}
              name="cron"
              type="time"
              value={preset.time}
              aria-invalid={invalidCron}
              aria-describedby={invalidCron ? hintId : undefined}
              onChange={(event) => changePreset({ ...preset, time: event.target.value })}
            />
            {invalidCron && (
              <span id={hintId} className="trg-error">
                Enter a valid time of day.
              </span>
            )}
          </label>
        )}
        {custom && (
          <div className="trg-stack">
            <label className="trg-schedule-time" htmlFor={`${id}-cron`}>
              {fields.cron.label}
              <input
                id={`${id}-cron`}
                name="cron"
                autoComplete="off"
                spellCheck={false}
                value={cron}
                maxLength={config.shape.cron.maxLength ?? undefined}
                aria-invalid={invalidCron}
                aria-describedby={hintId}
                onChange={(event) => {
                  setShowCustom(true);
                  onChange({ ...values, cron: event.target.value });
                }}
              />
            </label>
            <p id={hintId} className={invalidCron ? "trg-error" : "trg-muted"}>
              {invalidCron ? "Enter a valid five-field cron expression." : fields.cron.hint}
            </p>
          </div>
        )}
        <TimeZoneField
          value={values["timeZone"] ?? ""}
          invalid={invalid.has("timeZone")}
          disabled={disabled}
          onChange={(timeZone) => onChange({ ...values, timeZone })}
        />
      </div>
    </fieldset>
  );
}
