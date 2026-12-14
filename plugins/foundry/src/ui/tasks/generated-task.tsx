import { Markdown } from "@get-bb/plugin-sdk/app";
import { renderTask, type GeneratedTask } from "../../core/template";

/** Unsaved input or a plan from an earlier version may not be renderable. */
export function previewTask(...args: Parameters<typeof renderTask>) {
  try {
    return renderTask(...args);
  } catch {
    return null;
  }
}

export function GeneratedPreview({ task, className = "" }: { task: GeneratedTask; className?: string }) {
  return (
    <div className={`trg-generated ${className}`.trim()}>
      <strong>{task.title}</strong>
      <Markdown content={task.description} />
    </div>
  );
}
