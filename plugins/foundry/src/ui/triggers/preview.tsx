import { Disclosure } from "../shared/disclosure";
import type { Unmapped } from "../../core/webhooks";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { Trigger } from "../../core/model";
import type { managementContract } from "../../management-contract";
import type { TaskPlan } from "../../core/tasks";
import { Button } from "bb-plugins-ui";
import { Comparisons, reasons } from "../activity/evidence";
import { CopyId } from "../shared/copy";
import { Failure, isConflict } from "../shared/failure";

import { TaskLink } from "../activity/outcomes";
import { pageSize, projectKey, queries } from "../data/queries";
import { LoadMore, useCursorList } from "../shared/cursor-list";
import { QueryStatus } from "../shared/query-status";
import { formatDateTime } from "../shared/time";
import { GeneratedPreview } from "../tasks/generated-task";
import type { GeneratedTask } from "../../core/template";
import type { OutputValues } from "../../core/outputs";
import { groups, outputText, templateVariables, variableToken, type TemplateVariable } from "../../core/variables";
import { glyph, tooltip } from "../tasks/template/variables";

type Insert = (token: string, target: "title" | "instructions") => void;
function OutputInspector({
  outputs,
  insert,
  unavailable,
}: {
  unavailable: Unmapped | undefined;
  outputs: OutputValues;
  insert: Insert | undefined;
}) {
  const variables = templateVariables(outputs.type, unavailable);
  const values = outputText(outputs);
  const [target, setTarget] = useState<"title" | "instructions">("instructions");
  function row(variable: TemplateVariable) {
    const { key, label, type } = variable;
    return (
      <span className="trg-output-row">
        <var className="trg-template-chip" data-icon={glyph[type]} title={variableToken(key)}>
          {label}
        </var>
        <small title={tooltip(variable)}>{type === "Object" ? variable.semantic : type}</small>
        <code dir="auto">{values.get(key)}</code>
      </span>
    );
  }
  const children = new Map<string, TemplateVariable[]>();
  for (const variable of variables) {
    const separator = variable.key.lastIndexOf(".");
    const parent = separator < 0 ? variable.group : variable.key.slice(0, separator);
    const siblings = children.get(parent) ?? [];
    siblings.push(variable);
    children.set(parent, siblings);
  }
  function node(variable: TemplateVariable) {
    const { key } = variable;
    const actions = (
      <div className="trg-output-actions">
        <CopyId full value={variableToken(key)} label={key + " variable"} />
        {insert && (
          <Button aria-label={"Insert " + key} onClick={() => insert(variableToken(key), target)}>
            Insert
          </Button>
        )}
      </div>
    );
    if (variable.type !== "Object")
      return (
        <div key={key}>
          {row(variable)}
          {actions}
        </div>
      );
    return (
      <Disclosure key={key} defaultOpen label={row(variable)}>
        {actions}
        {children.get(key)?.map(node)}
      </Disclosure>
    );
  }
  return (
    <section className="trg-card trg-outputs" aria-label="Source outputs">
      <strong>Source outputs</strong>
      {insert && (
        <label>
          Insert into
          <select
            value={target}
            onChange={(event) => setTarget(event.target.value === "title" ? "title" : "instructions")}
          >
            <option value="instructions">Task description</option>
            <option value="title">Task title</option>
          </select>
          <small>Opens an unsaved edit using the variable path.</small>
        </label>
      )}
      {Object.entries(groups).map(([group, label]) => (
        <section key={group}>
          <h4>{label}</h4>
          {children.get(group)?.map(node)}
        </section>
      ))}
    </section>
  );
}

/** The task this trigger would propose. Simulated: a preview never creates a task or starts an agent. */
function Proposal({
  plan,
  wouldFire,
  generationError,
  generated,
}: {
  plan: TaskPlan;
  wouldFire: boolean;
  generationError: boolean;
  generated: GeneratedTask | undefined;
}) {
  return (
    <section className="trg-card trg-proposal" aria-label="Proposed task">
      <strong>
        {!wouldFire
          ? "No task would be proposed"
          : generationError
            ? "Task creation would be blocked"
            : plan.mode === "review"
              ? "Would wait for your review"
              : plan.agent
                ? "Would create a task and run preset " + plan.agent.id
                : "Would create a task automatically"}
      </strong>
      {generationError ? (
        <p role="alert">The task title is empty for this event. Add text to the title or choose another variable.</p>
      ) : generated ? (
        <GeneratedPreview task={generated} />
      ) : (
        <p>Task preview unavailable.</p>
      )}
      {plan.reference && (
        <p>
          Reference <TaskLink task={plan.reference} />
        </p>
      )}
      <p className="trg-simulated">This preview created no task and started no agent.</p>
    </section>
  );
}

export function Preview({
  unavailable,
  trigger,
  reload,
  plan,
  insert,
}: {
  unavailable?: Unmapped;
  insert?: Insert | undefined;
  trigger: Trigger;
  reload: () => void;
  plan?: TaskPlan | null | undefined;
}) {
  const rpc = useRpc<typeof managementContract>();
  const { projectId, id: triggerId, revision } = trigger;
  const [mode, setMode] = useState<"sample" | "retained">("sample");
  const [eventId, setEventId] = useState("");
  const { query: events, items: retained } = useCursorList({
    queryKey: [...projectKey(projectId), "events", triggerId],
    fetch: (cursor) => rpc.call("manage.events", { projectId, triggerId, limit: pageSize, ...cursor }),
    enabled: mode === "retained",
  });
  const preview = useMutation(
    {
      mutationFn: () =>
        rpc.call("manage.test", {
          projectId,
          triggerId,
          revision,
          ...(mode === "retained" ? { eventId } : {}),
        }),
    },
    queries,
  );
  const result = preview.data;
  const conflict = isConflict(preview.error);
  return (
    <div className="trg-form">
      <h3>Test trigger</h3>
      <p className="trg-muted">
        Preview a match without recording a firing, granting access, or advancing a cursor.
        {plan ? " No task is created and no agent starts." : ""}
      </p>
      <label>
        Event to test
        <select
          value={mode}
          disabled={preview.isPending}
          onChange={(event) => {
            setMode(event.target.value === "retained" ? "retained" : "sample");
            preview.reset();
          }}
        >
          <option value="sample">Generated sample</option>
          <option value="retained">Retained event</option>
        </select>
      </label>
      {mode === "retained" && (
        <>
          <QueryStatus
            query={events}
            className=""
            loading="Loading retained events…"
            fallback="Could not load retained events."
          />
          {events.isSuccess && !retained.length && <p>No retained events in this project.</p>}
          {retained.length > 0 && (
            <label>
              Retained event
              <select
                value={eventId}
                disabled={preview.isPending}
                onChange={(event) => {
                  setEventId(event.target.value);
                  preview.reset();
                }}
              >
                <option value="">Select an event</option>
                {retained.map((event) => (
                  <option key={event.id} value={event.id}>
                    {[event.subject, ...Object.values(event.data)].join(", ")} ({formatDateTime(event.occurredAt)})
                  </option>
                ))}
              </select>
            </label>
          )}
          <LoadMore query={events} className="" label="More events" />
        </>
      )}
      <div className="trg-actions">
        <Button
          onClick={() => preview.mutate()}
          disabled={preview.isPending || conflict || (mode === "retained" && !eventId)}
        >
          {preview.isPending ? "Testing…" : "Run preview"}
        </Button>
        {conflict && (
          <Button
            onClick={() => {
              preview.reset();
              reload();
            }}
          >
            Reload current revision
          </Button>
        )}
      </div>
      {preview.error && <Failure error={preview.error} fallback="Could not preview the trigger." />}
      {result && (
        <div className="trg-card" role="status">
          <dl className="trg-facts">
            <dt>Revision tested</dt>
            <dd>{result.revision}</dd>
            <dt>Predicate match</dt>
            <dd>{result.matched ? "Match" : "No match"}</dd>
            <dt>Effects</dt>
            <dd>Nothing was recorded.</dd>
            <dt>Live eligibility</dt>
            <dd>{result.wouldFire ? "Would fire" : "Would skip"}</dd>
            <dt>Reason</dt>
            <dd>{reasons[result.reason]}</dd>
            <dt>Affected readers</dt>
            <dd>
              {result.affectedSubscriptions.length === 0 ? (
                "None"
              ) : (
                <ul className="trg-id-list">
                  {result.affectedSubscriptions.map(({ pluginId, subscriptionId }) => (
                    <li key={subscriptionId}>
                      <CopyId value={pluginId} label="Plugin ID" />
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </dl>
          <Comparisons type={trigger.type} compared={result.compared} />
        </div>
      )}
      {result && <OutputInspector unavailable={unavailable} outputs={result.outputs} insert={insert} />}
      {result && plan && (
        <Proposal
          generationError={result.generationError === "empty_title"}
          generated={result.generated}
          plan={plan}
          wouldFire={result.wouldFire}
        />
      )}
    </div>
  );
}
