# bb-plugin-sentry-traces

## 0.3.0

### Minor Changes

- d307e2b: Send the bb project's name as `bb.project.name`, scrubbed and only with content capture on, like the thread title. The bb Agents dashboard gets a project name dropdown beside the project id dropdown, and its Projects table shows names and ids. Run the `sentry-dashboard` skill again to update an existing dashboard; that replaces its widgets and any edits made in Sentry's UI.

### Patch Changes

- c834ae4: The bb Agents dashboard has a **bb.project.id** dropdown in its filter bar, to show one bb project's agents. Run the `sentry-dashboard` skill again to add it to an existing dashboard; that replaces the dashboard's widgets and any edits made in Sentry's UI.

## 0.2.0

### Minor Changes

- 54a9dc5: Offer the Sentry dashboard in bb. The plugin's settings page has a **Sentry dashboard** section with a button that opens a new thread asking an agent to create it, and a link to the organization's dashboards. The command palette has **Sentry Traces: Create dashboard**. Once the first traces reach Sentry, a card offers it once, until you act on it or dismiss it.
- 20bc476: Add a `sentry-dashboard` skill with a script that creates or updates a "bb Agents" dashboard in Sentry. The dashboard shows cost, tokens, conversations, turns, tool and command failures, context fullness, rate limits, compactions, subagents, workflow runs and projects.

## 0.1.1

### Patch Changes

- bb7fd3b: Fix installation from npm. The package now ships its `src` entries, which BB requires next to the prebuilt bundles.

## 0.1.0

### Minor Changes

- caf839a: Introduce opt-in OTLP export to Sentry Agent Monitoring, privacy controls, trace provider integrations and a thread action for opening conversations in Sentry.
