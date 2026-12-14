import { z } from "zod";
import type { OtlpTraces } from "../src/core/otlp";

// Keep unrecognized fields so privacy checks inspect everything sent.
const attributes = z.array(
  z.looseObject({
    key: z.string(),
    value: z.union([
      z.looseObject({ stringValue: z.string() }),
      z.looseObject({ boolValue: z.boolean() }),
      z.looseObject({ intValue: z.string() }),
      z.looseObject({ doubleValue: z.number() }),
    ]),
  }),
);
const ids = { traceId: z.string(), spanId: z.string(), attributes };
const span = z
  .looseObject({
    ...ids,
    name: z.string(),
    kind: z.number(),
    startTimeUnixNano: z.string(),
    endTimeUnixNano: z.string(),
    status: z.looseObject({ code: z.number() }),
  })
  .extend({
    links: z.array(z.looseObject({ ...ids, flags: z.number() })).optional(),
    parentSpanId: z.string().optional(),
  });
const traces = z.looseObject({
  resourceSpans: z.array(
    z.looseObject({
      resource: z.looseObject({ attributes }),
      scopeSpans: z.array(
        z.looseObject({ scope: z.looseObject({ name: z.string(), version: z.string() }), spans: z.array(span) }),
      ),
    }),
  ),
});
export function readTraces(raw: RequestInit["body"]): OtlpTraces {
  if (typeof raw !== "string") throw new Error("Expected OTLP JSON");
  const body: unknown = JSON.parse(raw);
  if (!isTraces(body)) throw new Error("Invalid OTLP JSON");
  return body;
}
function isTraces(value: unknown): value is OtlpTraces {
  return traces.safeParse(value).success;
}

const messages = z.array(z.object({ parts: z.array(z.object({ type: z.string(), content: z.string() })) }));
export function readMessages(value: string) {
  return messages.parse(JSON.parse(value));
}

const status = z.looseObject({
  stats: z.looseObject({ textWithheld: z.number(), modelsWithheld: z.number() }),
  providers: z.unknown(),
  modelCatalog: z.unknown(),
});
export function readStatus(stdout: string) {
  return status.parse(JSON.parse(stdout));
}
