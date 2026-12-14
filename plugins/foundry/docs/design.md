# Design rationale

**A trigger answers "when did this condition match?" Consumers decide what to do next.** A trigger with no consumers still gives an agent a testable condition and a history. A dashboard and a task creator can use the same trigger without changing its source or filter. The [reader contract](trigger-contract.md) describes the interfaces. This page explains why they look this way.

## Principles

- One matching engine and one schema per source. Conditions are typed equality on declared fields, and repeated conditions mean AND. There is no expression language.
- Prompts, shell execution, thread creation, write-back and workflow state stay out of the core. A trigger is useful before anyone has authority to act on it.
- New triggers start disabled. Test runs the production matcher against a sample or retained event without recording a firing, advancing a cursor or calling a consumer. It reports the condition match and live eligibility separately.
- The BB project comes from the invoking thread or is passed explicitly. Names are unique per project. An identical create is repeatable, and a conflicting create fails with a diff.
- A grant permits reads only. It never implies that an integration is installed or work is done.
- The CLI, management RPC and panel share one service, one error table and one set of runtime schemas.

## Reliability

Definitions and immutable revisions live in one SQLite store, and credentials live in the private plugin directory. Capture records only allowlisted metadata. BB lifecycle callbacks are best effort until persisted.

Events deduplicate by project, source and a stable occurrence key. The event, each active revision's decision and the firing commit together, and a duplicate never re-evaluates against a newer revision. History is bounded by age and count, while occurrence keys outlive history for the supported retry window. Global pause records skips and suspends reads, and resuming never turns skips into work.

Consumers pull independently and checkpoint locally, so a crash can repeat a read. A unique ledger entry cannot guarantee one external effect. Consumers need downstream idempotency or reconciliation, and nothing replays side effects automatically.

## Ownership

| Owner | Responsibility |
| --- | --- |
| Source definitions (`src/core/sources.ts`) | Event type, data and config schemas, outputs, sample, resource identity and matching fields |
| Provider adapters (`src/webhooks/providers`) | Authentication, supported sender events, verification and projection into events |
| Webhook store (`src/webhooks/store.ts`) | Immutable ID and provider, credential reference, enabled state and project/resource scope |
| Trigger revision | Bound webhook, conditions and optional task plan |
| Catalog (`src/core/catalog.ts`) | Versioned presets over source definitions. Setup requirements come from the source and provider. |
| Ledger and Tasks (`src/ledger`, `src/tasks`) | Deduplication, decisions, grants, receipts, cancellation and action budgets |

One typed mapping connects sender event families to source types, and the UI, setup guidance and server validation all derive from it. Crypto, HTTP, secret storage and BB imports stay outside `src/core`. A new GitHub event family needs a projection, a source definition and tests, but no new gateway path, credential system, settings page or ledger code.

## Execution

| Option | Status |
| --- | --- |
| Record only | History, dashboards and debugging |
| Tasks | Default. One task per match, approved at activation. Bearer webhooks require per-match review. An approved automatic plan can delegate each task to a pinned preset. See [task actions](tasks.md). |
| Workflows, Automations, unattended thread spawn | Not integrated. None offers a plugin start operation with a caller-supplied idempotency key and a way to recover the result. |

Execution belongs to a separately authorized consumer. Never shell out from a listener or fall back to spawning a thread. Before each stage, verify project, trigger, revision, subscription and destination. Suspend on drift, pause or revocation, and treat event text as untrusted. A receipt proves acceptance, not completion. See [uncertain results](trigger-contract.md#uncertain-results).

Schedules record matches that the Tasks consumer can act on. They do not replace BB Automations: a migration could lose one-shot jobs, scripts, permissions or history, and two schedulers for the same work would duplicate it. Any migration needs a parity review and an explicit cutover with one active scheduler per job.

## Worker execution

Foundry adds a direct, user-confirmed worker consumer. A binding joins future firings to the active worker revision. It does not start agents in capture callbacks. Dispatch reserves a unique receipt first and treats uncertain writes as unknown. The caller can retrieve a prior request by UUID. BB does not guarantee exactly-once thread creation. See [Workers](workers.md).
