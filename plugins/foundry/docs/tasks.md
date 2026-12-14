# Task actions

A trigger's **Then** setting decides what happens on each match. Task actions require the BB Tasks plugin and a Tasks tracker linked to the BB project.

| Action | Result |
| --- | --- |
| **Create a task** (default) | Each firing creates a new task once the trigger is enabled. |
| **Propose a task for review** | Each firing waits in **Activity → Event history → Awaiting review** until someone creates or dismisses it. |
| **Record matches only** | History and [plugin subscribers](trigger-contract.md) only. No tracker needed. |

## Assignment

With **Create a task**, choose one:

- **Leave unassigned** creates the task in Backlog or To do. You can start an agent later from Activity.
- **Run with agent** creates the task and asks Tasks to start an agent with a Tasks preset. The preset sets the model, permissions and environment. When you enable the revision, review them along with the task instructions. For example, ask the agent to open a draft PR and leave merging to a reviewer.

Some sources are restricted to prevent loops and abuse:

- Thread events always create unassigned tasks.
- Bearer-token webhooks require review before creating a task.
- Switching to review removes agent assignment.

To automate an existing review trigger, edit it, choose **Create a task**, save the disabled revision and enable it. Resolve pending proposals first.

## The task template

The editor suggests a title, selects the tracker when only one is linked, and lets you edit a Markdown description and initial status (Backlog or To do).

- **Title:** one line, up to 160 characters.
- **Description:** Markdown, up to 2,000 characters as written. The rendered description is capped at 4,000 characters and shortened with an ellipsis.
- **Add reference** (optional) puts an existing task's key in the description. That task is not changed.
- **Include event details in task description** (off by default) appends the trigger name, the date and time, and the event's scalar outputs.
- **Preview generated task** renders a sample, or the next run for a schedule. After saving, **Test** can render a retained event.

### Variables

Edit **Task description** directly in BB’s composer. Edits update the trigger draft as you type. Enter applies the description locally and Shift+Enter adds a line. Only the Markdown text is stored. Applying edits sends no message and starts no task.

Type `{{` in the description to see variables for the selected event. Use the arrow keys and Enter or Tab to insert a suggestion, or Escape to dismiss the list. These suggestions are local to the task editor. **Insert variable** also works in the title. For example, `Triage {{issue}}` renders as "Triage GitHub issue #142", and `{{issue.number}}` renders just the number. Expand a reference in the menu to pick a nested field, and hover over a chip to see its path, type and sample.

| Source | Reference renders as | Fields |
| --- | --- | --- |
| Any | | `event.id`, `event.occurredAt` (UTC), `trigger.name`, `trigger.id`, `trigger.revision`, `formatted.date`, `formatted.time` |
| GitHub issue | `{{issue}}` → GitHub issue #142 | `issue.id`, `issue.number`, `issue.repository`, `issue.repository.id`, `issue.author`, `issue.author.id`, `action` |
| GitHub pull request | `{{pullRequest}}` → GitHub pull request #7 | `pullRequest.id`, `pullRequest.number`, `pullRequest.repository`, `pullRequest.repository.id`, `pullRequest.author`, `pullRequest.author.id`, `action` |
| Sentry | `{{issue}}` → Sentry issue 42 | `issue.id`, `issue.project`, `issue.project.id`, `action` |
| Custom webhook | | `eventName`, `status`, `resource`, `value` ([mapped fields only](custom-webhooks.md#field-contract)) |
| Thread created or failed | `{{thread}}` → Thread thr_demo | `thread.id`, `thread.providerId`, `thread.scope` |
| Task changed | `{{task}}` → TRG-1 | `task.id`, `task.key`, `task.status`, `change` |
| Schedule | `{{schedule}}` → Schedule trg_1 | `schedule.id` (the trigger ID), `schedule.timeZone` |

Dates and times use the schedule's time zone, or UTC for other sources. Samples use a synthetic event ID. An unsaved trigger previews as revision 1, and an edit previews the next revision.

Rendering makes one substitution pass. Unknown keys, expressions and malformed braces fail validation, and event values never become new variables. Treat all event values as untrusted text.

A custom webhook's `status`, `resource` and `value` are written by the sender. Wherever a title or the instructions insert one, Foundry writes it as `[untrusted event data: "<value>"]`, with the value JSON-escaped, so an agent can tell it from your own text. An empty value stays empty. The event data footer already carries its own untrusted heading and lists the values unchanged.

To see the exact outputs for a source, run `bb foundry describe <type> --json` for declared paths and types, or `bb foundry test <name> --sample --json` for resolved values.

## What happens after a match

An enabled automatic trigger queues each firing. A background service reserves it, rechecks that the trigger, project and tracker are still valid, and sends one `createTask` to Tasks. With an agent, it then sends one `delegate` with the pinned preset.

- Pause, disable, a revision change and reload cancel work that has not been sent. Work already sent may continue.
- Automatic creation is limited to 10 tasks per trigger and 50 per installation each UTC hour. Excess work is blocked for manual review and never replays.
- If the preset changes or disappears, the task is created unassigned. Save a new revision to resume delegation.
- A lost reply from Tasks leaves the result **uncertain**. Foundry never resends it. Check Tasks before acting.
- A started agent thread does not mean the work is done.

Firings, task creation and agent starts emit [OpenTelemetry spans](opentelemetry.md). For the calls Foundry makes to Tasks, see the [Tasks gateway](tasks-gateway.md). For CLI usage, see [task commands](cli.md#tasks).
