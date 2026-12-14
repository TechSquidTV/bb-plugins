# Stored data

Foundry stores records in a SQLite database and credentials in files, both in its private plugin directory, `<BB data directory>/plugins/foundry/`. This page lists every persisted field. Retention is in [limits](limits.md#retention).

## Storage version

The database uses schema version 2, stored in SQLite's `user_version` and independent of the package version. The ledger (`src/ledger`) creates every table, view and index in one transaction. It alone reads and writes the trigger, event, decision and task tables. The reader, webhook, resource and worker modules each query only their own tables, listed under their headings below.

> [!WARNING]
> Foundry refuses to open a database with another schema version or an unversioned `triggers` table. It reports `unsupported_storage_version` and leaves the file untouched. There is no automatic migration or reset.
>
> To start fresh, stop BB, back up the whole plugin directory and protected settings, then move the database and its SQLite sidecar files out of the directory. The new database has no triggers, grants, delivery history or pending actions. See [backup and recovery](webhooks.md#backup-and-recovery) for credentials.

## Tables

### Foundry and revisions

| Table | Field | Meaning |
| --- | --- | --- |
| `trigger_state` | `singleton` | Always 1 |
| | `paused` | Global pause. 1 stops matching and reads in every project. |
| | `tail` | Position of the newest firing. New grants start here. |
| `triggers` | `id`, `projectId`, `name` | Immutable ID, BB project, and the CLI name, unique per project |
| | `displayName` | Optional friendly name (1–64 characters), set at creation and never changed |
| | `type` | Event type |
| | `route` | Index key from the type and conditions. See [routing](#routing-and-occurrence-identity). |
| | `revision`, `enabled` | Current revision, and whether it records firings. Every edit creates a new disabled revision. |
| | `archived` | 1 when archived. Archiving also disables. |
| | `templateId`, `templateVersion` | Catalog template used at creation, or null. Never updated. |
| `trigger_revisions` | `triggerId`, `revision` | One row per saved revision |
| | `config` | JSON conditions |
| | `webhookId` | Bound webhook UUID, or null for internal sources |
| | `prunedThrough` | Highest firing position expired for readers. Earlier cursors report `cursor_expired`. |
| `trigger_plans` | `triggerId`, `revision` | Optional task plan for a revision, deleted with it |
| | `plan` | JSON: `trackerId`, `reference` (task `id` and `key`, or null), `title` and `instructions` as template text, `status` (backlog or todo), `mode` (review or automatic), optional `agent` (preset `id` and SHA-256 `fingerprint`, automatic only), optional `includeEventDetails` (default false) |

### Events and decisions

| Table | Field | Meaning |
| --- | --- | --- |
| `trigger_events` | `seq`, `projectId`, `eventId` | Storage order, BB project and deterministic event ID |
| | `type`, `subject` | Event type and [subject](#event-payload) |
| | `webhookId` | Receiving webhook UUID, or null. Hidden from readers. |
| | `receivedAt` | Receipt time in milliseconds. Drives retention. |
| | `payload` | [Normalized event JSON](#event-payload). Null once expired. The row stays for deduplication. |
| | `duplicateCount` | Repeated deliveries of the same occurrence |
| `trigger_decisions` | `seq` | Decision order, used for Activity paging and retention |
| | `eventSeq`, `triggerId`, `revision` | Which revision evaluated which event |
| | `reason` | `matched`, `mismatch`, `paused` or `disabled` |
| | `firingSeq` | Internal firing position when matched, otherwise null. Public firing IDs hash the trigger ID, event ID and receipt time. |
| `trigger_trace_context` | `firingSeq` | One per firing recorded while an [OpenTelemetry](opentelemetry.md) provider was registered. Deleted with the decision. |
| | `traceId`, `spanId`, `traceFlags` | W3C trace context of the firing span, so later task spans join its trace |

### Tasks

| Table | Field | Meaning |
| --- | --- | --- |
| `trigger_receipts` | `seq` | Firing position |
| | `queued` | 1 until the automatic consumer reserves or cancels the action |
| | `receipt` | JSON: `state` (pending, created, dismissed, blocked or uncertain), `task` (id and key, or null), `dispatch` (null, pending, started or uncertain), `threadId` (null until acknowledged). A blocked receipt may include `limit` (trigger or installation). |
| `trigger_action_budget` | `bucket`, `hour`, `used` | Trigger ID or installation key, UTC epoch hour, and automatic reservations used. Old buckets are removed on the next reservation. |

A SQLite trigger, `queue_tasks`, inserts a queued receipt when a firing is recorded for a revision with an automatic plan, so the decision and its queue entry commit together. Queued and pending receipts keep their decision and payload until cleanup after they settle. Dismissal stores only the final receipt.

### Grants

| Table | Field | Meaning |
| --- | --- | --- |
| `trigger_subscription_grants` | `subscription_id`, `project_id`, `trigger_id`, `revision`, `plugin_id` | One plugin's grant to read one trigger revision |
| | `start_after` | Firing position at approval. Only later firings are readable. |
| | `cursor_key` | Per-grant key that encrypts and authenticates cursors |
| | `last_read_at` | Last successful read, or null |

### Webhooks and resources

| Table | Field | Meaning |
| --- | --- | --- |
| `trigger_webhooks` | `id`, `value` | UUID and JSON with `id`, `generation` (for optimistic updates), `enabled`, `credential` (a credential file reference) and `settings` |
| `trigger_deliveries` | `seq`, `webhookId`, `receivedAt`, `value` | Delivery order, webhook (cascading), receipt time and JSON with `at`, nullable source `type`, `outcome` (test, ping, ignored, accepted, duplicate, rejected or error), `matches`, optional `failure` (`payload` or `capture`) and optional `previousKey` (authenticated with the old key during rotation) |
| `trigger_resources` | `id`, `projectId`, `type` | Saved resource name: UUID, BB project, and `github.issue`, `custom.webhook` or `sentry.issue`. Pull requests share the `github.issue` directory. |
| | `route`, `label`, `config` | Route unique per project and type, label (1–80 characters), and JSON with only `eventName`, `repositoryId`, or `installationId` and `sentryProjectId` |

Webhook `settings` hold `label`, the immutable `provider`, and `scopes`, each with `projectId`, source `type` and resource `config`. GitHub scopes distinguish `github.issue` from `github.pull_request`. Custom webhooks also store immutable `settings.custom`: `auth` (standard, hmac or bearer), the `eventName` path, the `deliveryId` path for hmac and bearer, and optional `status`, `resource` and `value` paths.

Deliveries keep the newest 20 per webhook for seven days. Rotation clears them. Removing a resource name leaves triggers unchanged.

### Worker definitions and runs

| Table | Stored fields |
| --- | --- |
| worker_library | name, revision and body containing a global definition: the display title, optional description, icon and color, instructions, optional structured mention ranges and harness. It has no role or execution settings. Immutable revisions are retained |
| worker_pins | project, name and the library revision that project has pinned |
| workers | project, name, revision, random mention token and body containing the display title, role, optional previous specialist role while primary, optional description, icon and color, instructions, optional structured mention ranges and resource descriptors, harness, revision identity and optional local execution settings (machine selection, host or provisioning provider ID, workspace type, base branch, environment provider ID and non-secret provider inputs). Immutable revisions are retained. The current_workers view selects each latest revision |
| factory_sources | project, approved machine and root label, SHA-256 digest of the linked file tree |
| worker_links | project, triggerId, triggerRevision, startSeq and body containing the worker name, revision, project, trigger identity and invocation brief |
| worker_runs | project, request id, created time, result thread, unique effect key for event delivery and body containing the project, worker name and revision, request ID, origin, requested harness and permission mode, started and optional finished times, thread link and state. Every record holds the request fingerprint, a SHA-256 digest of the parsed invocation, and both the requested and the resolved destination. Destination includes a pending flag while awaiting confirmation, machine and workspace labels, host ID, environment ID and branch when known. The optional destination issue is `mismatch` when BB reports a different identity or `unconfirmed` when resolution ends without a confirmed environment. These outcomes are separate from the thread state. Origin may include a parent thread, environment, reuse choice and patch digest or trigger and event IDs |

The panel shows 25 revisions per worker, 100 recent requests and 100 pending matches per page per project. Run history uses the 30-day window and retains unsettled records. Finished and unknown records age out of deduplication storage after 90 days on load or reservation. Interrupted dispatches without a thread become unknown after reload. Accepted runs retain their thread IDs and reconcile against BB on the next read. A failure or cancellation BB reports while the dispatch is still saving its thread ID is held in memory and applied when the ID is saved. No raw diff, manual brief or model reply is persisted by Foundry. BB threads have their own retention.

### Settings and files

- `webhookOrigin`: the optional public gateway HTTPS origin.
- `sentryCli`: the optional absolute Sentry CLI path. Empty means search the default locations.
- `webhook-credentials/<credential UUID>`: one secret or bearer token per file, mode 0600, in a 0700 directory. Orphan files are removed on startup.

During a rotation overlap, the old key and its expiry stay in memory only, for up to ten minutes. Responses expose only the expiry, as `overlapUntil`. Sentry setup stores the organization slug in the webhook label (`Sentry <organization>`) and each chosen Sentry project's slug, cut to 80 characters, as its resource label. It stores no integration slug or Sentry token.

Not stored: secret values in SQLite, signatures, raw requests, issue or thread text, parent thread IDs, the contents of referenced tasks, rendered task previews, one-off review edits, the review alert preference, repository hints and pasted JSON samples.

## Event payload

Every event has `id`, `projectId`, `type`, `schemaVersion` (1), `subject`, `occurredAt` (UTC) and allowlisted `data`.

| Type | Subject | Data | `occurredAt` |
| --- | --- | --- | --- |
| `bb.thread.created` | Thread ID | `scope`, `providerId` | Thread creation |
| `bb.thread.failed` | Thread ID | `scope`, `providerId` | Thread update |
| `bb.task.changed` | Task ID | `taskId`, `taskKey`, `change`, `status` | Task change |
| `github.issue` | Issue ID | `repositoryId`, `action`, `authorId`, `issueNumber` | Receipt |
| `github.pull_request` | Pull request ID | `repositoryId`, `action`, `authorId`, `pullRequestNumber` | Receipt |
| `sentry.issue` | Issue ID | `installationId`, `sentryProjectId`, `action` | Receipt |
| `custom.webhook` | SHA-256 of the delivery ID | `eventName`, `status`, `resource`, `value` | Receipt |
| `cron.tick` | Trigger ID | `cron`, `timeZone` | Scheduled instant |

## Routing and occurrence identity

An event only reaches triggers with the same route, and only projects with a trigger on that route store it. A trigger on the route whose other conditions differ records a `mismatch`.

| Type | Route | Occurrence key |
| --- | --- | --- |
| `bb.thread.created` | `bb.thread.created` | Thread ID |
| `bb.thread.failed` | `bb.thread.failed` | Thread and failed turn ID, or thread and update time |
| `bb.task.changed` | `bb.task.changed` | Task and change ID |
| `github.issue` | `github.issue:<repositoryId>` | Issue ID and action |
| `github.pull_request` | `github.pull_request:<repositoryId>` | Pull request ID, action and closing time (null when opened) |
| `sentry.issue` | `sentry.issue:<installationId>:<sentryProjectId>` | Issue ID and action, plus `lastSeen` for resolutions |
| `custom.webhook` | `custom.webhook:<eventName>` | SHA-256 of the delivery ID |
| `cron.tick` | `cron.tick:<triggerId>` | Trigger ID and scheduled UTC instant |

Webhook occurrence keys also include the webhook UUID and resource route. The event ID is a SHA-256 of the type, BB project and occurrence key. A repeat delivery increments `duplicateCount` and records no new decision.

## Test-only storage

The [reader probe](../examples/reader-probe) keeps its own `project_checkpoints` table, keyed by `projectId` and `subscriptionId`, with the last committed `cursor`. The fixture in `tests/consumer-recovery.test.ts` uses disposable `attempts` and `checkpoints` tables. Neither is part of the installed plugin's storage.
