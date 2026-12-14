import { useRpc } from "@get-bb/plugin-sdk/app";
import { useEffect, useId, useRef, useState } from "react";
import type { TaskRef } from "../../core/tasks";
import { managementContract } from "../../management-contract";
import { directoryOptions } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { LoadMore, useCursorList } from "../shared/cursor-list";
import { QueryStatus } from "../shared/query-status";
import { useSettled } from "../shared/settled";
import { plural } from "../shared/text";
import "./tasks.css";

const searchLimit = managementContract["tasks.search"].input.shape.search.maxLength ?? undefined;
type TaskPickerProps = {
  watching?: boolean;
  /** Open the search when the picker first renders. */
  startOpen?: boolean;
  projectId: string;
  trackerId: string;
  value: TaskRef | null;
  onChange: (value: TaskRef | null) => void;
  disabled: boolean;
};

function TaskSearch({
  projectId,
  trackerId,
  value,
  onChange,
  disabled,
  onClose,
}: TaskPickerProps & {
  onClose: () => void;
}) {
  const rpc = useRpc<typeof managementContract>();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const term = text.trim();
  const search = useSettled(term, !disabled);
  const waiting = term !== search;

  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.scrollIntoView?.({ block: "center" });
  }, []);

  const { query: results, items } = useCursorList({
    ...directoryOptions,
    queryKey: ["tasks.search", projectId, trackerId, search],
    enabled: !waiting && !disabled,
    fetch: (cursor) => rpc.call("tasks.search", { projectId, trackerId, search, ...cursor }),
  });
  // Pages can overlap when Tasks reorders between requests; keep each task once, in first-seen order.
  const tasks = [...new Map(items.map((task) => [task.id, task])).values()];

  return (
    <div
      className="trg-stack"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !disabled) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <label className="trg-task-field">
        Search tasks by key or title
        <input
          ref={input}
          type="search"
          value={text}
          maxLength={searchLimit}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
      </label>
      {!disabled && (
        <p className="trg-muted" role="status">
          {waiting || results.isLoading
            ? "Searching tasks…"
            : results.isFetchingNextPage
              ? "Loading more tasks…"
              : tasks.length > 0
                ? `${plural(tasks.length, "task")} loaded.`
                : results.isSuccess
                  ? "No matching tasks."
                  : ""}
        </p>
      )}
      {!waiting && (
        <>
          {tasks.length > 0 && (
            <ul className="trg-stack trg-task-results" aria-label="Matching tasks">
              {tasks.map(({ id, key, title }) => (
                <li key={id}>
                  <Button
                    disabled={disabled}
                    aria-pressed={value?.id === id}
                    onClick={() => {
                      onChange({ id, key });
                      onClose();
                    }}
                  >
                    <strong>{key}</strong>
                    <span>{title}</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {results.error && !disabled && (
            <QueryStatus
              query={results}
              fallback="Could not load tasks."
              retry={() => {
                if (results.isFetchNextPageError) void results.fetchNextPage();
                else void results.refetch();
              }}
            />
          )}
          {results.hasNextPage && !results.isFetchNextPageError && (
            <div>
              <LoadMore query={results} className="" label="Load more tasks" disabled={disabled} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ScopedTaskPicker({
  watching,
  startOpen = false,
  projectId,
  trackerId,
  value,
  onChange,
  disabled,
}: TaskPickerProps) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const unavailableAtStart = disabled || !projectId || !trackerId;
  const [open, setOpen] = useState(startOpen && !unavailableAtStart);
  const unavailable = disabled || !projectId || !trackerId;
  function close() {
    setOpen(false);
    toggle.current?.focus();
  }

  return (
    <fieldset className="trg-stack trg-task-group" aria-describedby={`${id}-hint`}>
      <legend>{watching ? "Task to watch" : "Current task reference (optional)"}</legend>
      <p id={`${id}-hint`} className="trg-muted">
        {watching
          ? "Choose a task to restrict which changes match."
          : "Link an existing task for context. Each task created by this trigger is a separate work item."}
      </p>
      <div className="trg-actions">
        {value && (
          <span>
            Linked task <strong>{value.key}</strong>
          </span>
        )}
        <Button
          ref={toggle}
          aria-expanded={open}
          aria-controls={id}
          disabled={unavailable}
          onClick={() => {
            if (open) close();
            else setOpen(true);
          }}
        >
          {open ? "Close task search" : value ? "Change task reference" : "Find a task"}
        </Button>
        {value && (
          <Button
            disabled={unavailable}
            onClick={() => {
              onChange(null);
              close();
            }}
          >
            Clear reference
          </Button>
        )}
      </div>
      <div id={id} hidden={!open}>
        {open && (
          <TaskSearch
            projectId={projectId}
            trackerId={trackerId}
            value={value}
            onChange={onChange}
            disabled={unavailable}
            onClose={close}
          />
        )}
      </div>
    </fieldset>
  );
}

export function TaskPicker(props: TaskPickerProps) {
  return <ScopedTaskPicker key={JSON.stringify([props.projectId, props.trackerId])} {...props} />;
}
