# OpenTelemetry

Foundry creates spans through the OpenTelemetry API but exports nothing itself. It has no endpoint, settings or exporter. Whatever tracer provider is registered in the BB server process receives the spans and decides sampling and destination. With no provider, nothing is recorded.

## Collect the spans

All BB plugins share the server's Node process, and the OpenTelemetry API keeps its tracer provider in a process-wide global. Any plugin that registers a provider receives Foundry’s spans, whichever loads first:

```ts
import { trace } from "@opentelemetry/api";
import { BasicTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";

trace.setGlobalTracerProvider(new BasicTracerProvider({
  spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({ url: "https://collector.example.com/v1/traces" }))],
}));
```

Register through `@opentelemetry/api` 1.9 or a later 1.x. Foundry bundles 1.9.0, and the API ignores providers registered through an older minor version. OpenTelemetry JS SDK 2.x supports API versions up to 1.9. The instrumentation scope is `bb-foundry`.

## Spans

Each firing is one trace.

| Span | Kind | Records |
| --- | --- | --- |
| `process <event type>`, such as `process github.issue` | Consumer, root | A recorded firing, timed at receipt |
| `create task` | Client | The call that sent a task to BB Tasks |
| `start agent` | Client | The call that asked BB Tasks to start an agent |
| `dispatch worker` | Client | Worker thread launch through BB |
| `provision environment` | Client | Elapsed time from dispatch to first confirmed environment, including any delay before reconciliation |

Action spans have error status when the result is uncertain. An action refused before anything was sent has no span.

An action can happen long after its firing, even after a restart. Foundry [stores](data.md#events-and-decisions) the firing's trace context so the action joins the same trace. Actions on firings recorded without a provider start their own trace. Firings are never reported retroactively.

## Attributes

Values are identifiers, numbers or fixed words. Titles, descriptions, instructions, preset settings, event payload fields and thread content are never reported.

| Attribute | Span | Value |
| --- | --- | --- |
| `cloudevents.event_id` | Root | Event ID |
| `cloudevents.event_source` | Root | First segment of the event type, such as `github` |
| `cloudevents.event_type` | Root | Event type |
| `cloudevents.event_subject` | Root | Event subject, such as an issue or thread ID |
| `foundry.project.id` | Root | BB project |
| `foundry.trigger.id`, `.name`, `.revision` | Root | The matching trigger revision |
| `foundry.firing.id` | Firing and Tasks spans | The firing |
| `foundry.project.id`, `foundry.worker.request_id`, `foundry.worker.revision`, `foundry.worker.origin`, `foundry.worker.state` | Worker spans | Correlate dispatch and environment confirmation by request ID. Automation runs join the firing trace when available. |
| `foundry.task.key`, `foundry.task.outcome` | `create task` | Task key if created, and `created` or `uncertain` |
| `foundry.task.key`, `foundry.preset.id`, `foundry.dispatch.outcome` | `start agent` | Task, preset, and `started` or `uncertain` |
| `gen_ai.conversation.id` | `start agent` | The agent's BB thread, once started |

`cloudevents.*` and `gen_ai.conversation.id` follow the OpenTelemetry semantic conventions. BB does not pass trace context into agent threads, so an agent's own spans form separate traces. Join them to the firing on `gen_ai.conversation.id`.
