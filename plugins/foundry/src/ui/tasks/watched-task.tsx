import { useState } from "react";
import type { TaskRef } from "../../core/tasks";
import { TaskPicker } from "./task-picker";
import { useTrackers } from "../data/queries";
import { QueryStatus } from "../shared/query-status";

export function WatchedTask({
  projectId,
  taskId,
  onChange,
  trackerId,
  setTracker,
  disabled,
}: {
  trackerId: string;
  setTracker: (id: string) => void;
  projectId: string;
  taskId: string;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  const trackers = useTrackers(projectId);
  const [chosen, setChosen] = useState<TaskRef | null>(null);
  const select = (ref: TaskRef | null) => {
    setChosen(ref);
    onChange(ref?.id ?? "");
  };
  return (
    <div className="trg-stack trg-wide">
      <label>
        Watch
        <select
          value={taskId && !trackerId ? "existing" : trackerId}
          onChange={(event) => {
            setTracker(event.target.value);
            select(null);
          }}
          disabled={disabled}
        >
          <option value="">Any task in this BB project</option>
          {taskId && !trackerId && (
            <option value="existing" disabled>
              Selected task {taskId}
            </option>
          )}
          {trackers.data?.map((tracker) => (
            <option key={tracker.id} value={tracker.id}>
              Choose a task in {tracker.name}
            </option>
          ))}
        </select>
      </label>
      <QueryStatus query={trackers} fallback="Could not load linked trackers." />
      {taskId && !chosen && <p>Watching task {taskId}. Select a tracker to change the task.</p>}
      {trackerId && (
        <TaskPicker
          watching
          projectId={projectId}
          trackerId={trackerId}
          value={chosen}
          onChange={select}
          disabled={disabled}
        />
      )}
    </div>
  );
}
