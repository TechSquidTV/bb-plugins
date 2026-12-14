import { createHash, randomUUID } from "node:crypto";

/** A new random trigger ID. */
export function triggerId(): string {
  return "trg_" + randomUUID();
}

/** A new random subscription ID. */
export function subscriptionId(): string {
  return "sub_" + randomUUID();
}

function digest(parts: readonly (string | number)[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** One event ID per occurrence in a project. Repeated deliveries of the same occurrence share it. */
export function eventId(type: string, projectId: string, occurrence: string): string {
  return "evt_" + digest([type, projectId, occurrence]);
}

/** Stable for replay, distinct after deduplication expires, independent of other projects' activity. */
export function firingId(triggerId: string, event: { eventId: string; receivedAt: number }): string {
  return "fire_" + digest([triggerId, event.eventId, event.receivedAt]);
}
