# Tasks gateway

[`src/tasks/gateway.ts`](https://github.com/techsquidtv/bb-plugins/blob/main/plugins/foundry/src/tasks/gateway.ts) is the only code that talks to the BB Tasks plugin (`tasks`). It calls the installed Tasks RPC through `bb.sdk.plugins.callRpc`, parses each reply with a narrow schema, stores nothing and never retries a write. For the user-facing behavior, see [task actions](tasks.md).

```ts
const tasks = createTaskGateway(bb);
tasks.projects(projectId)                                   // Tracker[] linked to this BB project
tasks.search({ projectId, trackerId, search, cursor? })     // { items: TaskChoice[], nextCursor }
tasks.validate(projectId, plan)                             // void, or throws TriggerError
tasks.create(projectId, plan, description, beforeSend)      // TaskRef
tasks.presets()                                             // Preset[] (src/core/preset.ts)
tasks.dispatch(projectId, trackerId, task, presetId, fingerprint, beforeSend) // worker threadId
```

| Method | Tasks RPC | Behavior |
| --- | --- | --- |
| `projects` | `listProjects` | Keeps trackers whose `linkedBbProjectId` matches |
| `search` | `listTasks` | Linked tracker only. Up to 20 rows per page. Tasks matches title, description and key. Returns ID, key, title and status. |
| `validate` | `listProjects`, `getTask`, `listPresets` | The tracker must be linked. A reference must still exist with the same key in a linked tracker. An `agent` preset must exist. |
| `create` | `createTask` | Rechecks the tracker and reference, calls `beforeSend()`, then sends one `createTask` with the full description. The caller writes the reference into the description. |
| `presets` | `listPresets` | Safe summaries. Presets with unknown values are left out. |
| `dispatch` | `listProjects`, `getTask`, `listPresets`, `delegate` | Checks tracker ownership, task ID, key and status (`backlog` or `todo`) and the preset fingerprint, then calls `beforeSend()` and sends one `delegate`. Tasks starts the worker and moves the task to `in_progress`. |

## Writes

`beforeSend` runs after every check, immediately before the RPC. It is the caller's chance to record intent, such as marking a receipt uncertain. If it throws, nothing is sent. If the RPC throws, the error reaches the caller unchanged and is not retried, because Tasks may already have acted.

For a review or a blocked creation, `tasks.create` accepts an optional validated `override` title and description for that one write. The tracker, reference and status stay fixed. Dismissal writes a final receipt without contacting Tasks. Creation and dismissal compete for one atomic reservation, so a created, pending, uncertain or dismissed result cannot be submitted again.

## Delegation

Saving a plan with `agent` checks the preset ID and fingerprint against Tasks. Only the background consumer chains a successful automatic creation into delegation, using the same checks as manual dispatch.

- If pause, disable or shutdown interrupts creation, a successful reply still records the task. Unsent delegation never resumes.
- If dispatch preflight fails, the task stays created with no dispatch.
- A lost delegation reply leaves an uncertain dispatch and blocks another attempt.

### Preset fingerprint

`fingerprint` is the SHA-256 of the provider, model, reasoning level, service tier, permission mode, environment kind, base branch, machine and instructions. Any change to what the worker runs, where, or with which permissions changes it, and dispatch refuses a stale fingerprint. The preset summary omits instructions, base branch and machine, but the fingerprint covers them.

Tasks accepts only task and preset IDs for delegation, so a change after the last check can still race the write. Closing that gap needs Tasks to check project ownership and the expected fingerprint atomically.

## Errors

Expected refusals throw a `TriggerError` with no Tasks payload, using the messages and hints in [`src/core/errors.ts`](../src/core/errors.ts).

| Code | Meaning |
| --- | --- |
| `invalid_task_search` | Invalid tracker ID, query over 128 characters or bad cursor |
| `tracker_not_linked` | The tracker is missing or linked to another BB project |
| `task_not_found` | The task is gone, changed key or left the linked trackers |
| `task_not_ready` | The task is not in `backlog` or `todo` |
| `preset_changed` | The preset was deleted or its fingerprint changed |
| `tasks_unavailable` | Tasks refused `createTask` or the call failed |

Transport and host errors propagate unchanged from the gateway. Task actions report them as `tasks_unavailable` and never log their messages, which can include task content.
