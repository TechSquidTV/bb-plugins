# Reader contract (experimental)

Other BB plugins can read a trigger's firings once the owner grants access. This page is for plugin authors.

- A **source** reports an event once.
- A **trigger** is a named, project-scoped filter over one source.
- A **firing** is an immutable record of a match.
- A **subscription** (grant) lets one plugin read future firings of one trigger revision.

A trigger works with zero subscriptions, and the source never needs to know its readers.

## Methods

All methods are on plugin ID `foundry`, call them with `bb.sdk.plugins.callRpc`, and are plugin-only. Schemas are published with `experimental_discoverable`. See [`src/contract.ts`](../src/contract.ts).

| Method | Request | Response |
| --- | --- | --- |
| `foundry.describe` | `projectId` | Every event type with its title, delivery, subject, schema version, condition fields, outputs and a sample |
| `foundry.subscriptions` | `projectId` | The caller's grants: `subscriptionId`, `triggerId`, event type, `revision`, `state`, `initialCursor` |
| `foundry.read` | `subscriptionId`, `cursor`, optional `limit` | `firings`, `nextCursor`, `hasMore` |

[`foundry.taskChanged`](task-events.md#publisher-api-foundrytaskchanged) is a separate endpoint for the Tasks plugin.

Each event carries `schemaVersion`. A breaking change gets a new version and an explicit migration warning. Switch on `event.type` to narrow `event.data`. [Stored data](data.md#event-payload) lists each type's fields.

## Use the client

Import the typed client from `bb-plugin-foundry/client`. It uses only type imports from the SDK, so your plugin supplies its own SDK. [`examples/reader-probe`](../examples/reader-probe) is a complete consumer.

```ts
const client = createFoundryClient(bb);
const { subscriptions } = await client.subscriptions({ projectId });
for (const grant of subscriptions) {
  if (grant.state !== "active") continue;
  const { subscriptionId } = grant;
  const cursor = loadCheckpoint(projectId, subscriptionId) ?? grant.initialCursor;
  const page = await client.read({ subscriptionId, cursor, limit: 25 });
  if (page.firings.some(({ event }) => event.projectId !== projectId)) throw new Error("project_mismatch");
  acceptAndCheckpoint(projectId, subscriptionId, page.firings, page.nextCursor);
}
```

The example reads one page per grant for fairness. When `hasMore` is true, schedule another pass. On failure, back off and refresh the grant list.

A page looks like this (synthetic IDs):

```json
{
  "firings": [{
    "id": "fire_0d622422ef7e31c84ac9261778bc2067dc7c38c06a765840e29b9bf566172fff",
    "triggerId": "trg_3",
    "revision": 1,
    "event": {
      "id": "evt_7",
      "projectId": "proj_demo",
      "type": "bb.thread.created",
      "schemaVersion": 1,
      "subject": "thr_demo",
      "occurredAt": "2026-12-12T10:00:00Z",
      "data": { "scope": "root", "providerId": "codex" }
    }
  }],
  "nextCursor": "cur_42",
  "hasMore": false
}
```

## Reading rules

**Cursors**

- A grant starts at the tail when approved. There is no implicit historical work.
- Cursors and firing IDs are opaque. Cursors follow commit order, not event time.
- A page advances only past returned firings. An empty page returns the input cursor.
- A page holds at most 100 firings and 64 KiB.
- When caught up, stop. Read again on explicit demand or an event in your own plugin. Don't poll.

**Checkpoints**

- Save the next cursor only **after** durably accepting the page. For example, insert work unique on (`subscriptionId`, firing ID) and save the cursor in the same transaction.
- After a crash, the same page may come back. A read never proves that work ran.

**Errors**

- `cursor_expired`: the cursor is behind pruned history. `CursorExpiredError` exposes `recovery.oldestCursor` and `recovery.tailCursor`. Tell the operator about the gap before choosing one.
- `not_found` / `trigger_not_found`: the trigger was deleted. `foundry.subscriptions` omits such grants.
- `forbidden`: the grant was revoked, or the request crossed projects.

**Lifecycle**

- Editing a trigger creates a disabled revision. Moving to it suspends old grants, which need fresh approval.
- Disable and global pause stop matching and suspend reads. Re-enabling the same revision keeps its cursor and may expose unread history.
- Revocation stops reads immediately. Data already read stays with the reader.
- If Foundry is missing or disabled, carry on with your own work, back off and show a degraded status. Never read another plugin's storage.

## Security

- The plugin ID comes from the host's `experimental_caller`. Client calls to reader methods are rejected. The host acts as owner on plugin calls, so user identity alone grants nothing.
- Each grant is scoped to a project, plugin and trigger revision, and is rechecked on every page. A cursor is never authorization and cannot be reused across projects.
- BB plugins run with full server trust. These checks govern this API but cannot sandbox a malicious plugin.

Future producers must use approved schemas in a plugin-owned namespace, derive source and provenance server-side, reject unknown or oversized fields, record causation depth and fail closed on cycles. Never treat event data as instructions.

## Uncertain results

If your plugin writes somewhere and the reply is lost, the write may or may not have happened. Never resend it, and never infer failure from elapsed time. [`tests/consumer-recovery.test.ts`](https://github.com/techsquidtv/bb-plugins/blob/main/plugins/foundry/tests/consumer-recovery.test.ts) demonstrates the pattern:

1. Reserve the operation before sending. A crash after reserving is uncertain, even if the provider never saw the request.
2. On reload, read again from the unchanged cursor. The reservation blocks a second attempt. Hold the operation for reconciliation.
3. Commit the receipt and next cursor together only on one verified matching receipt. Missing, unrelated or ambiguous receipts leave the checkpoint unchanged.
4. The next firing gets its own operation.

Without trustworthy lookup evidence from the destination, leave the operation unresolved and inspect it manually.

## Conformance

The SDK test harness simulates two readers that each receive one firing. It checks that a restarted reader sees the same ID, that one reader's cursor doesn't affect the other, that revocation denies the old cursor, and that impersonation, foreign projects, stale revisions and retention gaps are refused. It also checks that payloads exclude prompts, titles, paths, outputs and secrets.

### Live check with the reader probe

[`examples/reader-probe`](../examples/reader-probe) repeats these checks against a real BB server. It keeps a SQLite checkpoint per project and subscription. `bb reader-probe reset --project <id>` clears one project's checkpoints.

1. Create a `cron.tick` trigger with `* * * * *` in UTC, enable revision 1 and grant access to `trigger-reader-probe`. The preview lists the cron fields and a tail start.
2. After two ticks, read both firings without committing.
3. Reload both plugins and read again. The same two firing IDs return.
4. Read with `--commit`. The next read returns nothing.
5. Revoke the grant. A read now fails with `forbidden`. Disable the trigger and run `bb plugin uninstall trigger-reader-probe`.

No thread is created and nothing acts on a firing.
