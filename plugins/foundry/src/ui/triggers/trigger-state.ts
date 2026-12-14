import type { Trigger } from "../../core/model";
import type { Status } from "../shared/status-badge";

type TriggerState = "archived" | "enabled" | "paused" | "disabled";

export function stateOf(trigger: Trigger, paused: boolean): TriggerState {
  return trigger.archived ? "archived" : !trigger.enabled ? "disabled" : paused ? "paused" : "enabled";
}

export const triggerStates: Record<TriggerState, Status> = {
  archived: { tone: "unknown", icon: "Archive", label: "Archived" },
  enabled: { tone: "ready", icon: "CircleCheck", label: "Enabled" },
  paused: { tone: "attention", icon: "Pause", label: "Paused" },
  disabled: { tone: "unknown", icon: "Circle", label: "Disabled" },
};

/** The human name when one is set. The internal name stays available under Details. */
export function triggerTitle(trigger: Pick<Trigger, "displayName" | "name">): string {
  return trigger.displayName ?? trigger.name;
}
