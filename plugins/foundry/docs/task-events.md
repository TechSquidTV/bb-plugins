# Thread and task events

Three BB sources record lifecycle changes without polling. They capture identifiers only.

| Type | Conditions | Data | Subject | Delivered by |
| --- | --- | --- | --- | --- |
| `bb.thread.created` | `scope` (child or root), `providerId` | `scope`, `providerId` | Thread ID | BB `thread.created` callback |
| `bb.thread.failed` | `scope`, `providerId` | `scope`, `providerId` | Thread ID | BB `thread.failed` callback |
| `bb.task.changed` | `change` (created or status), `status`, `taskId` | `change`, `status`, `taskId`, `taskKey` | Task ID | The Tasks plugin |

Threads started by plugins can match too. Thread triggers never start agents automatically, which prevents loops.

## `bb.thread.failed`

Fires when a thread in the project enters `error`. Foundry reads the thread ID, provider ID and whether the thread has a parent. It discards error text, title, prompts, output and the parent ID.

A thread can fail, recover and fail again. Each failed turn is a separate event, keyed by thread and turn request ID, or by the thread's update time when BB reports no turn. A redelivered callback counts as a duplicate.

## `bb.task.changed`

> [!WARNING]
> The current Tasks plugin does not publish task changes. You can save, test and share a `bb.task.changed` trigger, but it records nothing until Tasks calls `foundry.taskChanged`. Foundry never polls Tasks to compensate.

`status` is the status after the change: `backlog`, `todo`, `in_progress`, `in_review`, `done` or `canceled`.

### Publisher API: `foundry.taskChanged`

This plugin-only RPC on plugin `foundry` accepts calls only when the host reports the caller as plugin `tasks`. Anyone else gets `forbidden` / `tasks_caller_required`.

| Field | Type | Meaning |
| --- | --- | --- |
| `projectId` | string | BB project linked to the task's tracker |
| `trackerId` | string | Tasks tracker that owns the task |
| `taskId` | string | Stable task ID, used as the event subject |
| `taskKey` | string | Display key such as `TRG-19`, starting with the tracker prefix and a dash |
| `change` | `created` or `status` | New task, or status change |
| `status` | task status | Status after the change |
| `changeId` | string | Stable ID of this change, such as an activity row ID. Foundry deduplicates the tracker ID, task ID and change ID as a tuple. Reuse it on every retry. |
| `occurredAt` | ISO 8601 | When the change happened |
| `origin` | `person`, `agent` or `trigger` | Who caused it |

Unknown fields are rejected. Titles, descriptions, assignees, comments and instructions are never accepted.

The response is `{ "outcome": "recorded" }` or `{ "outcome": "ignored_trigger_origin" }`. `recorded` means accepted, not that a trigger matched.

Foundry checks, in order:

1. **Caller** is plugin `tasks`.
2. **Origin.** `trigger` is acknowledged and never recorded. Tasks must set it for any change made on behalf of a Foundry consumer, so that consumer work cannot fire another trigger.
3. **Project.** `trackerId` must be linked to `projectId` (`forbidden` / `tracker_not_in_project`), and `taskKey` must use its prefix (`invalid` / `task_key_mismatch`).
4. **Deduplication** on `task:<taskId>:<changeId>`.

### Publisher example

Call after the task change commits. Never block the Tasks write on Foundry, and never retry with a new `changeId`.

```ts
async function publishTaskChange(bb: BbPluginApi, change: {
  bbProjectId: string; trackerId: string; task: { id: string; key: string; status: TaskStatus };
  kind: "created" | "status"; activityId: string; at: Date; causedByTrigger: boolean; byAgent: boolean;
}) {
  try {
    await bb.sdk.plugins.callRpc({
      pluginId: "foundry",
      method: "foundry.taskChanged",
      input: {
        projectId: change.bbProjectId, trackerId: change.trackerId,
        taskId: change.task.id, taskKey: change.task.key,
        change: change.kind, status: change.task.status,
        changeId: change.activityId, occurredAt: change.at.toISOString(),
        origin: change.causedByTrigger ? "trigger" : change.byAgent ? "agent" : "person",
      },
      outputSchema: z.object({ outcome: z.enum(["recorded", "ignored_trigger_origin"]) }),
    });
  } catch {
    // Foundry missing, disabled or refusing: keep the task change and surface degraded status.
  }
}
```
