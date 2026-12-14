# Limits

## Capture

- Foundry only sees events that arrive while it is installed, enabled and configured. Nothing is backfilled, and nothing is polled.
- A lifecycle callback lost before its SQLite transaction commits leaves no record. Capture failures log a generic warning only.
- Missed [schedule](schedule.md) ticks never replay.
- `bb.task.changed` needs a [Tasks publisher](task-events.md#bbtaskchanged), which the current Tasks build lacks.
- GitHub discovery suggests a repository name from a BB remote but cannot look up a new numeric ID offline.

## Webhooks

| Limit | Value |
| --- | --- |
| Webhooks | 100, each allowing up to 100 project/resource pairs |
| Saved resource names | 100 per project and source type |
| Body size | 256 KiB |
| Body read time | 1 second |
| Requests, gateway and plugin each | 600 starts per minute, 16 concurrent |
| Requests per enabled webhook | 120 per minute, 4 concurrent |
| Standard Webhooks freshness | 5 minutes. HMAC and bearer have no freshness check. |
| Deduplication window | 90 days |
| Delivery history | Newest 20 per webhook, for 7 days |

Rate limits are in-memory fixed windows that reset on restart. Over the limit, the response is HTTP 429. Unknown and disabled webhooks return 404. A request without a well-formed credential header is refused before its body is read.

Settings counts pre-verification refusals for each enabled webhook since the last reload or rotation. It excludes installation-wide throttling and requests that arrive while the webhook's settings change, which get 401.

Each source deduplicates by its own [occurrence key](data.md#routing-and-occurrence-identity). A replay can be accepted again after deduplication expires.

## Tasks

- Automatic task creation is capped at 10 per trigger and 50 per installation each UTC hour, across all sources. Failed and uncertain attempts count. Excess work is blocked for manual review.
- Tasks has no idempotency key or receipt lookup. A lost reply is **uncertain**, and Foundry never resends it. Check Tasks before acting again.
- Pause, disable and reload cancel unsent work. Nothing replays automatically.

## Readers

- A retry can return the same firing. Readers must checkpoint after durably accepting work, and a read never proves a downstream effect.
- Resuming or re-enabling can expose unread history. Exact backlog is unknown because checkpoints belong to readers.
- A page returns at most 100 firings and 64 KiB. A cursor behind pruned history fails with `cursor_expired`.

## Panel

- A modified draft is protected only while the panel stays open. Closing BB, reloading or leaving for another BB destination discards it without asking. The Settings round trip keeps it.
- Review alerts compare counts during one panel visit. A replacement proposal at the same count does not alert.

## Trust model

Use Foundry on trusted personal BB instances.

- Management RPC accepts any authenticated BB client (app, CLI or agent) and rejects plugin callers. It has no owner role or project membership check beyond verifying the project exists.
- BB plugins run with server privileges. Grants control the reader API but cannot sandbox a malicious plugin.
- Plugin-started threads can match thread triggers. A consumer that starts threads must guard against loops and enforce its own concurrency and permissions.

## Retention

| Data | Kept |
| --- | --- |
| Event payloads | 10,000 across projects, up to 30 days |
| Decisions | 10,000 across projects, up to 30 days |
| Occurrence keys (for deduplication) | 90 days |

Every evaluated trigger uses one decision, so on a busy installation decisions can expire before their events. Queued and in-flight task actions keep their decision and payload until they settle, without extending reader access. Pruning runs during capture and history reads, so an idle database can hold older rows until activity resumes.
