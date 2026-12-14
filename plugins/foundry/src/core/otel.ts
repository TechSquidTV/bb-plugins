/**
 * What Foundry reports to OpenTelemetry: span names and allowlisted attributes. Identifiers,
 * numbers and fixed words only. Event attributes follow the CloudEvents semantic conventions.
 */

type Attributes = Record<string, string | number>;

export type FiringFacts = {
  firingId: string;
  projectId: string;
  triggerId: string;
  triggerName: string;
  revision: number;
  eventId: string;
  eventType: string;
  subject: string;
  receivedAt: number;
};

/** A call Foundry made for a firing, such as creating a task or starting an agent. */
export type ActionSpan = { name: string; start: number; end: number; ok: boolean; attributes: Attributes };

export function firingSpan(facts: FiringFacts) {
  return {
    name: "process " + facts.eventType,
    time: facts.receivedAt,
    attributes: {
      "cloudevents.event_id": facts.eventId,
      "cloudevents.event_source": facts.eventType.split(".")[0] ?? facts.eventType,
      "cloudevents.event_type": facts.eventType,
      "cloudevents.event_subject": facts.subject,
      "foundry.project.id": facts.projectId,
      "foundry.trigger.id": facts.triggerId,
      "foundry.trigger.name": facts.triggerName,
      "foundry.trigger.revision": facts.revision,
      "foundry.firing.id": facts.firingId,
    } satisfies Attributes,
  };
}

export function actionSpan(
  firingId: string,
  name: string,
  start: number,
  end: number,
  ok: boolean,
  attributes: Attributes,
): ActionSpan {
  return { name, start, end: Math.max(start, end), ok, attributes: { "foundry.firing.id": firingId, ...attributes } };
}
