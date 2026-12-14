# Foundry for BB

Define [reusable workers](docs/workers.md), invoke them from BB conversations and review requests from project events, schedules and authenticated webhooks. Foundry supports a subset of Open Factory Spec 0.1. Tasks is optional.

**Breaking change from Triggers.** Foundry uses a new installation, database, webhook headers, RPC methods, CLI and reader package. Recreate grants and credentials explicitly. Avoid duplicate delivery by pausing old rules before enabling replacements.

- **Event-driven.** BB lifecycle callbacks, signed webhooks, a Tasks publisher and one-shot timers. No polling.
- **Safe by default.** New triggers start disabled. You can test them against a sample or a recorded event before enabling.
- **Explicit access.** Plugins read matches only after the owner grants access to a specific trigger revision.

## Install

Requires BB 0.52 or later. Foundry is in development and not on npm yet. Run a local build from the root of the [BB plugins workspace](https://github.com/techsquidtv/bb-plugins):

```sh
pnpm install
pnpm build
bb plugin install path:. --plugin foundry
```

Keep the checkout in place while using a path install.

A clean install has no triggers or credentials. If this BB instance has run Foundry before, check the [storage requirements](docs/data.md#storage-version) first. Public firing IDs are opaque, including on replay, so readers that deduplicate by ID should finish outstanding work before upgrading.

## Quick start

In BB, open **Foundry** (the factory icon in the navigation rail). Choose **New worker** or start with Code Reviewer. Give it a description, choose a model and write instructions with BB’s composer. Save it in the global library. Choose **Run** and select a project to preview a one-off run. You can reuse it across projects, each with its own execution settings and trigger bindings. See [Workers](docs/workers.md) for mentions, repository linking and approvals.

To create an event rule, open **Automations**.

1. Choose **New trigger** or pick a template in **Catalog**.
2. Set **When** (the event and its conditions) and **Then** (create a task, propose one for review, or record matches only).
3. Save. The trigger starts as a disabled draft.
4. Open **Test** and run it against a sample or a retained event.
5. **Enable** the revision.
6. Check **Activity → Event history** for matches.

The same flow from the CLI:

```sh
bb foundry create new-codex --on bb.thread.created --where providerId=codex
bb foundry test new-codex --sample
bb foundry enable new-codex --revision 1
bb foundry activity new-codex --firings
```

## Sources

Each trigger watches one event type. Every condition you set must equal the event's field. Conditions you leave unset match anything.

| Type | Conditions | Setup |
| --- | --- | --- |
| `bb.thread.created` | `scope` (child or root), `providerId` | None |
| [`bb.thread.failed`](docs/task-events.md#bbthreadfailed) | `scope`, `providerId` | None |
| [`bb.task.changed`](docs/task-events.md) | `change`, `status`, optional `taskId` | A Tasks build that publishes changes. The current one does not. |
| [`cron.tick`](docs/schedule.md) | `cron`, `timeZone` | None |
| [`github.issue`](docs/github.md) | `repositoryId`, `action` (opened, triaged), optional `authorId` | A repository webhook |
| [`github.pull_request`](docs/github.md) | `repositoryId`, `action` (opened, closed, merged), optional `authorId` | A repository webhook with Pull requests access |
| [`sentry.issue`](docs/sentry.md) | `installationId`, `sentryProjectId`, `action` (created, resolved) | The Sentry CLI on the BB host |
| [`custom.webhook`](docs/custom-webhooks.md) | `eventName`, optional `status`, `resource`, `value` | Standard Webhooks, HMAC-SHA256 or bearer token |

All webhook sources need the [dedicated gateway](docs/webhooks.md).

## Documentation

**Use Foundry**

- [Using Foundry in BB](docs/guide.md): the trigger list, editor, Test, Activity, review, Catalog and Settings
- [Task actions](docs/tasks.md): creating tasks, running agents and writing task templates
- [CLI](docs/cli.md)
- [Limits](docs/limits.md), [privacy](docs/privacy.md) and [stored data](docs/data.md)

**Connect sources**

- [Webhook gateway](docs/webhooks.md): deploy, test and rotate credentials
- [GitHub](docs/github.md), [Sentry](docs/sentry.md) and [custom webhooks](docs/custom-webhooks.md)
- [Schedules](docs/schedule.md)
- [Thread and task events](docs/task-events.md)

**Build on Foundry**

- [Reader contract](docs/trigger-contract.md): read firings from another plugin
- [OpenTelemetry](docs/opentelemetry.md): collect firing and task spans
- [Management RPC](docs/management.md), [Tasks gateway](docs/tasks-gateway.md), [design rationale](docs/design.md) and [UI conventions](docs/ui.md)
- [Agent skill](skills/foundry/SKILL.md)

## Development

Use the workspace versions of Node and pnpm. From the repository root:

```sh
pnpm check                                       # format, lint, types, knip and all tests
pnpm build
pnpm exec vp test run --project plugins/foundry # Foundry tests only
pnpm --filter bb-plugin-foundry check:reader    # after building
```

Tests use a fake BB host, SQLite, local HTTP fixtures and a simulated DOM. `check:reader`, which CI also runs, packs the plugin, installs the tarball in a temporary directory, builds the [reader probe](examples/reader-probe) and exercises its checkpoints and error handling against a fake host. Run example commands from `plugins/foundry`.
