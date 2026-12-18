# bb-plugin-sentry-traces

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
