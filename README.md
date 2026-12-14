# BB plugins

Plugins for [BB](https://getbb.app), each published to npm and versioned on its own.

| Plugin | Status | What it does |
| --- | --- | --- |
| [Workspace Tree](plugins/workspace-tree/README.md) | 0.1.0 | File explorer for the active thread, with Git decorations, file operations and icon themes. |
| [Sentry Traces](plugins/sentry-traces/README.md) | 0.1.0 | Sends agent runs, tool calls, model time and token usage to [Sentry Agent Monitoring](https://docs.sentry.io/product/agents/). Off until you add a DSN. |
| [Foundry](plugins/foundry/README.md) | In development, not released | Reusable workers you run from conversations, schedules, webhooks and project events, defined with Open Factory Spec. |

All plugins require BB 0.52 or later and use the MIT license.

## Install

Install a released plugin from npm:

```sh
bb plugin install npm:bb-plugin-workspace-tree@0.1.0
bb plugin install npm:bb-plugin-sentry-traces@0.1.0
```

Foundry is not on npm yet. To run it or any other local build from a clone, install dependencies, build, and install by name from the repository root:

```sh
pnpm install
pnpm build
bb plugin install path:. --plugin workspace-tree
```

**Moving from the standalone repositories.** Sentry Traces and Workspace Tree keep their plugin IDs, so installing the
new source replaces the old one and keeps its settings. Foundry replaces Triggers with a new plugin ID and storage:
nothing carries over, so pause old rules and reconfigure credentials before enabling Foundry.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the toolchain, checks, adding a plugin and the release process.
