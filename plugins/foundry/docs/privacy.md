# Privacy

Foundry keeps event metadata in a SQLite database on the BB server and secrets in its private plugin directory. BB may keep both across disable, reload and uninstall. Every stored field is listed in [stored data](data.md).

Never put secrets in task plans, resource labels, trigger names or filter values. The panel, CLI output and agent transcripts can show them.

## What is captured

| Source | Kept | Discarded |
| --- | --- | --- |
| BB threads | Thread ID, provider ID, scope, timestamps | Titles, prompts, responses, error text, environment paths, transcripts and parent thread IDs |
| BB tasks | Task ID and key, change, status | Titles, descriptions, assignees, comments, instructions |
| [GitHub](github.md#what-is-recorded) | Issue or pull request ID and number, repository and author IDs, action | Titles, bodies, usernames, labels, raw payloads |
| [Sentry](sentry.md#what-is-recorded) | Installation UUID, project and issue IDs, action, `lastSeen` | Titles, actors, stack traces, everything else |
| [Custom webhooks](custom-webhooks.md#field-contract) | The four mapped fields and a hash of the delivery ID | All other fields |

IDs and timestamps can still reveal activity. Map only non-sensitive custom fields.

## Credentials

- Secrets are written once from a write-only field and kept in files outside SQLite, query caches, responses, logs and telemetry.
- **Generate secret** uses 32 random bytes in the browser. Copying puts it on the system clipboard, where clipboard managers may keep it. Clear the clipboard afterwards.
- A rotation can keep the old signing key in memory for up to ten minutes. Skip this for a suspected compromise.
- Anyone holding a webhook's credential can submit events within its allowed scope. Bearer webhooks authenticate only possession of the token, so they require manual task review.
- Turn off body, header and signature logging at every proxy.

The JSON mapping preview parses samples locally and clears them on close. Only the chosen paths are saved. Use redacted samples.

## Who can see what

- **The BB owner**, through the panel and CLI, sees trigger configuration, normalized event metadata, grants and up to 20 authenticated deliveries per webhook over seven days. Responses omit reader cursors and key material.
- **Granted plugins** read future matching metadata for one trigger revision and may keep their own copies. Revoking stops further reads but cannot recall data already read. Review the recipient before approving.
- **BB Tasks** receives the rendered title and description when Foundry creates a task, including variable values, a reference key and, if enabled, the event details footer. The footer uses the same fields as the variable picker, minus Sentry installation IDs and cron expressions. Tasks controls its own retention.
- **Agent presets** approved at activation get each new task, including any mapped event values. Permissions come from the preset. Foundry stores only the preset ID and fingerprint and never shows preset instructions.
- **OpenTelemetry** spans carry identifiers only, never content. Foundry exports nothing itself. See [OpenTelemetry](opentelemetry.md).

## Outbound requests

Foundry contacts a provider in one case only: **Sentry setup**. When you choose **Connect** or run `bb foundry sentry`, it runs the Sentry CLI on the BB host with that CLI's own sign-in. It runs the binary directly, never through a shell, and never from an event listener.

- It keeps organization slugs and names and project IDs, slugs and names from the listings, and nothing else.
- It reads installations to find its own, keeping only installation UUIDs and integration slugs in memory.
- It creates an internal integration with `event:read` and Issue webhooks pointed at the gateway. The client secret goes from the CLI output straight to the credential store, never into arguments, responses, logs or SQLite.
- If setup fails after the integration is created, Foundry deletes it. Failures are logged by category only.

Everything else stays local:

- Task searches ask the local Tasks plugin, and Foundry stores only the chosen reference's ID and key.
- Repository discovery reads the BB project's remote and returns only a validated github.com `owner/repo`, never a URL, credential or path.
- Link parsing and resource search run in the panel.
- The matcher makes no outbound requests. Review alerts stay in the panel.

The [test sender](../examples/test-webhook.ts) is a separate script that posts a fixed test body to the HTTPS URL you give it. It refuses redirects. Check the destination before entering a credential.

## Worker execution

Worker definitions and automation briefs are private project data in the plugin database and visible to the BB owner. Linking a repository writes worker definitions to that machine. Do not put secrets in these files. A confirmed invocation sends the instructions, request, applicable event metadata and any selected diff to a BB agent thread. Its provider may send that content to an external service. Review the destination and permissions before starting. See [Workers](workers.md) for details.
