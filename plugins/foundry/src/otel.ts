import { ROOT_CONTEXT, SpanKind, SpanStatusCode, isSpanContextValid, trace } from "@opentelemetry/api";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { firingSpan, type ActionSpan } from "./core/otel";
import type { TraceRecords } from "./ports";

const scope = "bb-foundry";
const batch = 256;

/**
 * OpenTelemetry instrumentation through the global API only. Foundry starts spans and never
 * exports them: whichever tracer provider is registered in the BB server process, such as one
 * from an OpenTelemetry plugin, receives them. With none registered, every call is a no-op.
 */
export function createOtel(bb: Pick<BbPluginApi, "log">, records: TraceRecords) {
  // Firings recorded before this load are not reported: their spans would arrive out of time.
  let cursor = records.lastFiring();
  // Resolve per call, so a provider registered after Foundry loads, or replaced later, is used.
  const tracer = () => trace.getTracer(scope);

  /** Report firings recorded since the last call. Called after each committed ledger change. */
  function firings() {
    try {
      for (let rows = records.firingsAfter(cursor, batch); rows.length; rows = records.firingsAfter(cursor, batch)) {
        for (const { firingSeq, ...facts } of rows) {
          const { name, time, attributes } = firingSpan(facts);
          const span = tracer().startSpan(name, { kind: SpanKind.CONSUMER, startTime: time, attributes }, ROOT_CONTEXT);
          span.end(time);
          // Keep the firing's span context so later actions, even after a restart, join its trace.
          const context = span.spanContext();
          if (isSpanContextValid(context)) records.saveContext(firingSeq, context);
          cursor = firingSeq;
        }
      }
    } catch {
      bb.log.warn("Could not report firings to OpenTelemetry.");
    }
  }

  /** Report a call made for a firing, as a child of the firing's span when one was recorded. */
  function action(firingSeq: number | null, { name, start, end, ok, attributes }: ActionSpan) {
    try {
      const parent = firingSeq === null ? null : records.context(firingSeq);
      const context = parent ? trace.setSpanContext(ROOT_CONTEXT, { ...parent, isRemote: true }) : ROOT_CONTEXT;
      const span = tracer().startSpan(name, { kind: SpanKind.CLIENT, startTime: start, attributes }, context);
      span.setStatus({ code: ok ? SpanStatusCode.OK : SpanStatusCode.ERROR });
      span.end(end);
    } catch {
      bb.log.warn("Could not report an action to OpenTelemetry.");
    }
  }

  return { firings, action };
}
