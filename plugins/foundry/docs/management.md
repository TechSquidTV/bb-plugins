# Management RPC

The panel, settings page and CLI manage triggers through client-only RPC methods. This page is for contributors. Other plugins should use the [reader contract](trigger-contract.md).

The [management contract](https://github.com/techsquidtv/bb-plugins/blob/main/plugins/foundry/src/management-contract.ts) defines every `workers.*`, `factory.*`, `manage.*`, `feed.*`, `webhooks.*`, `discovery.*`, `resources.*`, `sentry.*` and `tasks.*` method. The CLI and RPC are thin adapters over one [service](https://github.com/techsquidtv/bb-plugins/blob/main/plugins/foundry/src/service.ts) and share its validation, revision checks and [error table](../src/core/errors.ts).

## Caller identity

Every method requires the host-supplied `experimental_caller.kind === "client"` and rejects plugins. The host classifies the app, the CLI and agents all as clients. This identity separates management from the reader surface. It does not prove a request came from the UI and carries no owner role or project membership. Foundry checks that the project exists and scopes every project operation to it. Pause and status are global. See the [trust model](limits.md#trust-model).

## Errors

A refusal's code is the error kind (`invalid`, `not_found` or `conflict`) and its message is the error code. Allowlisted details travel as `issues`:

| Error | Issues |
| --- | --- |
| `invalid_config` | Validation paths and messages |
| `trigger_name_conflict` | The differing `type` or `config.<field>` paths |
| `invalid_template` | The plan field |

Condition values are never included. Repeating an idempotent create with a different plan fails with `plan_conflict`.

## Methods

**Workers.** `workers.list` includes `latest`, a summary of each worker’s most recent retained run independent of the project activity limit. `workers.save` preserves the current role on edits. `factory.primary` takes `projectId`, the displayed `linked` flag and two worker references (`current` and `next`), each with `name` and `revision`. Review [primary worker changes](workers.md#primary-worker) before sending it.

**Queries.** Global status, project lists, trigger detail, retained events, activity and evidence. The list, `feed.list` and `feed.pending` accept a null project ID for **All projects**. The server gets ordered project IDs from BB, including the personal project. Search and filters apply before paging, and a change in the project list invalidates old cursors. Mutations always need one project.

**Activity.** `feed.list` pages decisions with a descending cursor bound to project, source and outcome. Each row includes its trigger, the task mode of the recorded revision, the current plan when revisions match, and the receipt. One aggregate also returns `projectPending` (Activity badge) and the source-filtered `pending` (inbox). `feed.pending` counts retained firings of enabled current review revisions with evidence and no receipt, even while paused.

**Drafts.** `manage.create` and edits take a `type` and a `config` record of strings. Edits merge `config` into current conditions, and an empty string clears an optional field. Edit, activation and discard carry the displayed revision. Edit also carries the grants the operator reviewed, failing with `revision_conflict` or `grants_changed` so the UI can reload.

**Names and previews.** `manage.create` accepts an optional immutable `displayName`. For a revision with a plan, `manage.test` includes a simulated `generated` title and description. A blank title omits `generated` and returns `generationError: "empty_title"`. Decisions, comparisons, affected subscriptions and `outputs` are still returned.

**Outputs.** `manage.test` and CLI `test` return nested `outputs` for the simulated event, even when it would not fire. The `outputs` group uses top-level paths, and the `event`, `trigger` and `formatted` groups are prefixed with their name. The required `outputs.type` discriminates the union. For example, after checking `outputs.type === "github.issue"`, `outputs.issue.number` is a number. `outputs.type` cannot be used as a template variable.

Output descriptors in `foundry.describe` have `key`, `label`, `group` and `type` (String, Number, Boolean, DateTime, Enum, Object or List). Enums declare `choices`, and lists declare scalar `items`. Objects declare a `semantic` identifier, a child `display` field and a text `prefix`. GitHub and Sentry both expose `issue` with different semantics.

**Catalog.** `manage.create` accepts an optional `template` pin. Only an exact bundled version with a matching type is accepted; anything else fails with `template_changed`. Template conditions are defaults that `config` overrides. `manage.detail` returns the pin even after edits. `manage.nextRuns` returns five UTC timestamps.

**Archive.** `manage.archive` takes the project, trigger, displayed revision and archived state. Archiving disables and suspends grants. Archived triggers accept no edits, activation, grants or discard.

**Access.** Grant preview, confirmation and revocation work for every source. The recipient must be installed, and a new grant starts at the ledger tail. Responses never include reader cursors or key material.

**Webhooks.** `webhooks.list` returns endpoint summaries, origin, scopes, delivery history and bindings. `webhooks.save`, `webhooks.enable` and `webhooks.remove` use optimistic `generation` checks, and creation and rotation take a write-only secret. External sources require `webhookId` on create. Edits keep the binding unless replaced, and rebinding creates a disabled revision. Internal sources reject bindings.

**Resources and discovery.** `resources.list`, `resources.save` and `resources.remove` manage saved names for a BB project, accepting only a label and provider IDs. Removing one doesn't affect triggers or grants. `discovery.get` returns a GitHub `owner/repo` hint from the project's remote, or null.

**Sentry.** `sentry.organizations` includes `gatewayOrigin` (the validated origin, or null). `sentry.connect` accepts an optional `gatewayOrigin` for first setup, validates it before calling Sentry, and saves it only when creating an integration. A conflicting configured origin returns `webhook_origin_changed`. See [Sentry](sentry.md).

## Tasks

`tasks.projects`, `tasks.search`, `tasks.presets`, `tasks.create`, `tasks.dismiss` and `tasks.dispatch` wrap the [Tasks gateway](tasks-gateway.md). Trackers are limited to those linked to the project. `tasks.presets` takes an empty input because presets are installation-wide.

A `plan` on create or edit belongs to one revision. On edit, omitting it keeps the plan and `null` clears it.

| Plan | Activation requires | Result |
| --- | --- | --- |
| `mode: "review"` | Nothing extra | Each firing waits for `tasks.create` or `tasks.dismiss` |
| `mode: "automatic"` | `confirmAutomatic: true` | Each firing queues one task creation |
| Automatic with `agent` | `confirmAutomatic` and `confirmAgent` | Each new task is also delegated once |

Only automatic plans on non-thread sources can carry `agent`. Lists report these plans as `taskMode: "automatic"` with `runsAgent: true`.

A matched decision and its queue entry commit together. A background service wakes on ledger changes, reserves the firing, rechecks eligibility and sends one creation request.

The three action methods carry project ID, trigger ID, revision, event ID and `confirm: true`. They require retained evidence, the current enabled revision and an unpaused installation.

- A creation blocked before sending can be retried with confirmation. Creating a blocked task manually never starts an agent.
- `tasks.dispatch` needs a created task with no dispatch, the current preset fingerprint and separate confirmation.
- Pause, disable, revision changes and reload cancel queued work. An interrupted reservation or lost reply becomes uncertain and is never resent.

Neither a reader grant nor a preview grants authority to act.
