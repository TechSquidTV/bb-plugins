# CLI

Run `bb foundry --help` for every command and option. Add `--json` for machine-readable output.

Project commands run in the current project thread's BB project, or pass `--project <id>`. Each prints the resolved `projectId` first. `status`, `pause`, `resume`, `sources`, `describe`, `catalog`, `schedule` and `webhooks` need no project.

## Workers and factories

Use `workers list`, `runs list`, `factory export`, `factory import` and `factory sync`. See [Workers](workers.md) before applying or writing files. To start a run at the worker’s saved destination with an explicit `--permission` choice (`accept-edits`, `auto` or `full`), review the saved revision, supply a unique request UUID and confirm explicitly. Use `workers list --json` to inspect the machine and workspace. Add `--provision` only to approve creating a new machine for that run. Reuse the UUID only for the identical request after a transport failure. Changed inputs and records without a fingerprint are rejected. Check Activity before starting new work. Factory import requires a preview followed by `--approve <token>`.

```sh
bb foundry workers run code-reviewer --revision 1 --permission accept-edits --request "Review the current diff" --id <uuid> --confirm
```

## Commands

| Command | Purpose |
| --- | --- |
| `status`, `pause`, `resume` | Show or change the global pause, which applies to every project |
| `sources`, `describe <type>` | List event types, or show one type's condition fields, outputs and sample |
| `catalog [--search <words>]` | List bundled templates |
| `schedule --cron <expr> [--time-zone <zone>]` | Preview the next five UTC runs |
| `webhooks` | List webhook IDs, allowed resources and delivery status |
| `list [--status <state>] [--search <text>]` | List triggers in a project. `--status archived` shows archived triggers. |
| `create <name>` | Create a disabled trigger with `--on <type>` or `--template <id>[@version]` |
| `edit <trigger> --revision <n>` | Save a new disabled revision. Add `--preview` to see the change and affected grants. |
| `show <trigger>` | Show the definition, Tasks plan, template pin, grants and next scheduled runs |
| `test <trigger> --sample` or `--event <id>` | Preview whether an event would fire. Records nothing. |
| `enable <trigger> --revision <n>`, `disable <trigger>` | Turn recording on or off |
| `archive`, `restore <trigger> --revision <n>` | Archive, or restore as disabled |
| `discard <trigger> --revision <n>` | Delete a disabled draft with no grants or retained firings |
| `activity <trigger> [--firings]` | List decisions, newest first |
| `inspect <trigger> --event <id>` | Show the recorded event, each compared field and the duplicate count |
| `events <trigger>` | List retained events to use with `test --event` |
| `subscribe <trigger> --revision <n> --plugin <id>` | Preview (`--preview`) or grant (`--confirm`) read access |
| `unsubscribe <subscription-id>` | Revoke a grant |
| `tasks ...` | [Task actions](#tasks) |
| `sentry ...` | [Sentry setup](sentry.md#set-up-sentry) |

## Conditions

`--where field=value` sets one condition and can repeat. Repeated conditions must all match. On `edit`, `field=` clears an optional field and unspecified fields keep their values.

```sh
bb foundry create new-codex --on bb.thread.created --where providerId=codex
bb foundry edit new-codex --revision 1 --where scope=root --preview
```

Webhook sources also need `--webhook <id>` from `bb foundry webhooks`:

```sh
bb foundry create bugs --on github.issue --webhook "$WEBHOOK_ID" --where repositoryId=123 --where action=opened
```

Repeating an identical `create` returns the existing trigger. A conflicting one fails and shows the differences.

## Templates

`--template <id>[@version]` starts from a catalog template. Without a version, the latest one is used. `--where` overrides its starting values, and schedules keep the template's stored time zone unless you set `timeZone`. The CLI applies only the template's conditions. Pass `--plan` for a task. If the pinned version no longer exists, creation fails with `template_changed`.

## Tasks

A plan is JSON passed to `create` or `edit` with `--plan`. Always pass the full plan. On `edit`, `--clear-plan` removes it and omitting both flags keeps it.

```json
{
  "trackerId": "<tracker-id>",
  "reference": null,
  "title": "Triage {{formatted.date}}",
  "instructions": "Review new tasks and propose priorities.",
  "status": "todo",
  "mode": "automatic"
}
```

| Field | Values |
| --- | --- |
| `trackerId` | From `bb foundry tasks projects` |
| `reference` | `null` or `{"id": "<task-id>", "key": "<task-key>"}` from `bb foundry tasks search --tracker <id> --search <query>` |
| `title`, `instructions` | [Templates](tasks.md#the-task-template), up to 160 and 2,000 characters |
| `status` | `backlog` or `todo` |
| `mode` | `automatic` or `review` |
| `agent` | Optional, automatic only: `{"id": "<preset-id>", "fingerprint": "<64-hex>"}` from `bb foundry tasks presets` |
| `includeEventDetails` | Optional, default `false` |

Enabling an automatic plan requires `--confirm-automatic`. A plan with `agent` also requires `--confirm-agent`.

```sh
bb foundry create daily --template daily-triage --plan "$PLAN"
bb foundry test daily --sample
bb foundry enable daily --revision 1 --confirm-automatic
```

Act on individual firings with the event ID from `activity --firings`. Each action requires `--confirm`.

```sh
bb foundry tasks create <trigger> --revision <n> --event <event-id> --confirm
bb foundry tasks dismiss <trigger> --revision <n> --event <event-id> --confirm
bb foundry tasks dispatch <trigger> --revision <n> --event <event-id> --preset <id> --fingerprint <hex> --confirm
```

`create` sends a proposal or retries a blocked task. `dismiss` closes a proposal permanently. `dispatch` starts an agent on a created task that has no dispatch yet.
