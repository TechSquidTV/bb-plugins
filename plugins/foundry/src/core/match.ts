import type { Unmapped } from "./webhooks";
import { z } from "zod";
import { TriggerError } from "./errors";
import { sourceOf, type Definition, type TriggerEvent } from "./sources";

export const matchReason = z.enum(["matched", "mismatch", "paused", "disabled"]);
export type MatchReason = z.infer<typeof matchReason>;
export const comparison = z.strictObject({
  field: z.string(),
  expected: z.string().nullable(),
  actual: z.string(),
});
export type Comparison = z.infer<typeof comparison>;
export const decision = z.strictObject({
  matched: z.boolean(),
  wouldFire: z.boolean(),
  reason: matchReason,
  compared: z.array(comparison),
});
export type Decision = z.infer<typeof decision>;

type Values = Record<string, string | number | undefined>;

/** Compare every config field. An unset optional field matches any value. */
export function compare(definition: Definition, data: TriggerEvent["data"]): Comparison[] {
  const config: Values = definition.config;
  const actual: Values = data;
  return Object.keys(sourceOf(definition.type).fields).map((field) => ({
    field,
    expected: config[field] === undefined ? null : String(config[field]),
    actual: String(actual[field]),
  }));
}

/** Generate event data that satisfies a definition's conditions. */
export function sample(definition: Definition, unmapped: Unmapped = []): TriggerEvent["data"] {
  const { data, sample } = sourceOf(definition.type);
  const values = { ...sample, ...definition.config };
  if ("eventName" in values) for (const key of unmapped) values[key] = "";
  return data.parse(values);
}

function describe(compared: Comparison[], live: { paused: boolean; enabled: boolean }): Decision {
  const matched = compared.every(({ expected, actual }) => expected === null || expected === actual);
  const reason: MatchReason = !matched ? "mismatch" : live.paused ? "paused" : !live.enabled ? "disabled" : "matched";
  return { matched, wouldFire: reason === "matched", reason, compared };
}

/** Evaluate an event, or a generated sample when none is given. */
export function evaluate(
  trigger: Definition & { enabled: boolean },
  paused: boolean,
  event?: TriggerEvent,
  unmapped?: Unmapped,
): Decision {
  if (event && event.type !== trigger.type) throw new TriggerError("event_not_found");
  return describe(compare(trigger, event?.data ?? sample(trigger, unmapped)), { paused, enabled: trigger.enabled });
}
