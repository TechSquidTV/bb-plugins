import { Disclosure } from "../../shared/disclosure";
import type { Trigger } from "../../../core/model";
import { exampleEvent, resolveOutputs, type OutputValues } from "../../../core/outputs";
import { sourceOf, type Definition, type EventType } from "../../../core/sources";
import type { TaskPlan } from "../../../core/tasks";
import { renderResolvedTask, type GeneratedTask } from "../../../core/template";
import type { Unmapped } from "../../../core/webhooks";

import { GeneratedPreview } from "../../tasks/generated-task";
import type { PlanErrors } from "../../tasks/plan-errors";

type Example = { outputs: OutputValues; task: GeneratedTask | null };

/**
 * Outputs of a sample event for a complete draft, and the task they would generate when the
 * title and description are valid. Null while the draft is incomplete.
 */
export function taskExample({
  plan,
  draft,
  name,
  trigger,
  at,
  unavailable,
  errors,
}: {
  plan: TaskPlan | null;
  /** The parsed conditions, or undefined while they are incomplete or under review. */
  draft: Definition | undefined;
  name: string;
  trigger: Trigger | undefined;
  /** When the sample event occurs. */
  at: string;
  unavailable: Unmapped;
  errors: PlanErrors;
}): Example | null {
  if (!plan || !draft) return null;
  const owner = {
    name: name || sourceOf(draft.type).title,
    id: trigger?.id ?? "trg_sample",
    revision: trigger ? trigger.revision + 1 : 1,
  };
  const event = exampleEvent(draft, at, owner.id, unavailable);
  try {
    const outputs = resolveOutputs(owner, event);
    return { outputs, task: !errors.title && !errors.instructions ? renderResolvedTask(plan, outputs) : null };
  } catch {
    // Draft fields may still be incomplete during editing.
    return null;
  }
}

export function TaskExample({ type, task }: { type: EventType; task: GeneratedTask | null | undefined }) {
  return (
    <Disclosure className="trg-wide trg-preview-task" label="Preview generated task">
      {task ? (
        <>
          <p className="trg-muted">Example using {type === "cron.tick" ? "the next run" : "sample event data"}</p>
          <GeneratedPreview task={task} />
        </>
      ) : (
        <p className="trg-muted">Complete the conditions and task template to see a preview.</p>
      )}
    </Disclosure>
  );
}
