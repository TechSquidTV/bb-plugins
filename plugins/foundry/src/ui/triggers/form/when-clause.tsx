import type { validateDraft } from "./validate";
import { useId } from "react";
import { external, sourceOf, providerFor, type EventType } from "../../../core/sources";
import type { Hook } from "../../../core/webhooks";
import { ScheduleFields } from "../../schedule/schedule-fields";
import { SchedulePreview } from "../../schedule/schedule-preview";
import type { SchedulePreviewResult } from "../../schedule/use-schedule-preview";
import { QueryStatus } from "../../shared/query-status";
import type { Access } from "../../integrations/access";
import { EventPicker } from "../../integrations/event-picker";
import { OriginPicker, type Origin } from "../../webhooks/origin";
import { WebhookFilters } from "../../webhooks/webhook-filters";
import { ConnectionStatus } from "../connection-status";
import { fieldsOf, SourceIcon, type FormValues } from "../source";
import { ConditionField } from "./condition-field";

/**
 * The When clause: the event, and for it the connected resource and webhook, the schedule or
 * the conditions on the event.
 */
export function WhenClause({
  locked,
  type,
  onType,
  projectId,
  values,
  onValues,
  invalid,
  disabled,
  issues,
  access,
  origins,
  webhookId,
  selected,
  onPick,
  onConnect,
  unmapped,
  overlapping,
  schedule,
  watchTracker,
  onWatchTracker,
}: {
  /** A saved trigger or template keeps its event. */
  locked: boolean;
  type: EventType | "";
  onType: (type: EventType) => void;
  projectId: string;
  values: FormValues;
  onValues: (values: FormValues) => void;
  invalid: Set<string>;
  disabled: boolean;
  issues: ReturnType<typeof validateDraft>["issues"] | undefined;
  access: Access;
  origins: Origin[];
  webhookId: string | undefined;
  /** The bound webhook, when the project can use it. */
  selected: Hook | undefined;
  onPick: (origin: Origin) => void;
  onConnect: () => void;
  unmapped: readonly string[];
  /** Another webhook also covers this resource. */
  overlapping: boolean;
  schedule: SchedulePreviewResult;
  watchTracker: string;
  onWatchTracker: (trackerId: string) => void;
}) {
  const id = useId();
  const hooks = access.health;
  const webhook = external(type) ? providerFor(type) : undefined;
  return (
    <section className="trg-clause trg-when" aria-labelledby={`${id}-when`}>
      <div className="trg-clause-row">
        <h3 id={`${id}-when`} className="trg-clause-word">
          When
        </h3>
        {locked ? (
          type && (
            <span className="trg-clause-chip">
              <SourceIcon type={type} />
              {sourceOf(type).title}
            </span>
          )
        ) : (
          <EventPicker
            errorId={issues?.source ? id + "-source-error" : undefined}
            type={type}
            access={access}
            onType={onType}
          />
        )}
      </div>
      {issues?.source && (
        <p id={id + "-source-error"} role="alert" className="trg-error">
          {issues.source}
        </p>
      )}
      {type && (
        <div className="trg-conditions">
          {webhook && external(type) && (
            <div className="trg-wide trg-stack">
              <OriginPicker
                key={type + projectId}
                type={type}
                projectId={projectId}
                origins={origins}
                settled={!hooks.isFetching}
                webhookId={webhookId}
                values={values}
                disabled={disabled}
                error={issues?.origin ?? issues?.scope}
                onPick={onPick}
                onConnect={onConnect}
              />
              {selected && <ConnectionStatus projectId={projectId} webhook={webhook} id={webhookId} />}
              {selected && !selected.enabled && (
                <p className="trg-muted">
                  This webhook is disabled, so nothing is delivered yet. You can save the draft now and enable the
                  webhook in Catalog → Integrations before enabling the trigger.
                </p>
              )}
              <QueryStatus query={hooks} fallback="Could not load connected webhooks." />
              {unmapped.length > 0 && (
                <p role="alert" className="trg-error" data-field-error tabIndex={-1}>
                  {issues?.mapping ??
                    `Clear filters for unmapped fields (${unmapped.join(", ")}) or choose another webhook.`}
                </p>
              )}
              {overlapping && (
                <p role="alert">
                  Another webhook covers this resource. Separate subscriptions can create duplicate tasks.
                </p>
              )}
              {selected?.settings.custom && (
                <p className="trg-muted">
                  Only mapped fields are available. Treat all incoming values as untrusted.{" "}
                  {selected.settings.custom.auth === "bearer" && "Bearer webhooks require manual task review."}
                </p>
              )}
            </div>
          )}
          {type === "bb.task.changed" && (
            <p className="trg-muted trg-wide trg-clause-hint">{sourceOf(type).delivery}</p>
          )}
          {external(type) && type !== "custom.webhook" ? (
            <WebhookFilters
              key={type + projectId}
              type={type}
              values={values}
              onChange={onValues}
              invalid={invalid}
              disabled={disabled}
            />
          ) : type === "cron.tick" ? (
            <>
              <ScheduleFields values={values} onChange={onValues} invalid={invalid} disabled={disabled} />
              <SchedulePreview preview={schedule} timeZone={values["timeZone"] ?? "UTC"} />
            </>
          ) : (
            fieldsOf(type).map(([field, { label }]) => (
              <ConditionField
                key={field}
                type={type}
                field={field}
                label={label}
                id={`${id}-${field}`}
                value={values[field] ?? ""}
                onChange={(next) => onValues({ ...values, [field]: next })}
                invalid={invalid.has(field)}
                disabled={disabled}
                projectId={projectId}
                watchTracker={watchTracker}
                onWatchTracker={onWatchTracker}
                mapping={selected?.settings.custom}
              />
            ))
          )}
        </div>
      )}
      {issues?.watch && (
        <p role="alert" data-field-error tabIndex={-1} className="trg-error">
          {issues.watch}
        </p>
      )}
    </section>
  );
}
