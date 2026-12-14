# Sentry

Foundry records Sentry issues being **created** or **resolved**. It sets up a Sentry internal integration for you through the [Sentry CLI](https://cli.sentry.dev) on the BB host, so you never copy a Sentry secret by hand.

Each Sentry organization gets one webhook in Foundry. Several BB projects and triggers can share it.

## Set up Sentry

1. Set up the [gateway](webhooks.md). For the first integration, set **Public webhook gateway origin** in Foundry settings or enter it in the **Connect a Sentry project** dialog. **Save gateway and connect** saves the origin host-wide, even if Sentry then refuses.
2. On the BB host, install the Sentry CLI and sign in as an organization owner or manager:

   ```sh
   curl https://cli.sentry.dev/install -fsS | bash
   sentry auth login
   ```

   Organization auth tokens (`sntrys_…`) can list projects but cannot create integrations. If BB can't find the binary on its `PATH`, `~/.local/bin`, `/opt/homebrew/bin` or `/usr/local/bin`, set **Sentry CLI path** in Foundry settings.

   Creating an integration requires `org:write` or `org:admin` in the CLI login, even for organization owners. Reusing a connected integration does not require these scopes. If Foundry reports missing permission, use the following command on the BB host with `jq` installed. It keeps the existing scopes because `--scope` replaces the list. Review the requested permissions in Sentry and retry the connection.

   ```sh
   scopes=$(sentry api / | jq -er '.auth.scopes | join(",")') && sentry auth refresh --scope "$scopes,org:write"
   ```

3. Connect a project. In a trigger's **When** or in **Catalog → Integrations**, choose **Connect a Sentry project**, then the organization and project. The picker lists up to 1,000 projects. From the CLI:

   ```sh
   bb foundry sentry orgs
   bb foundry sentry projects --organization acme
   bb foundry sentry connect --organization acme --sentry-project 4501234 --sentry-project 4505678
   ```

   `connect` prints the webhook ID and installation UUID to use with `create --webhook` and `--where`.

4. Create a trigger for the project and action, enable it, then create or resolve a disposable issue. Check **Recent deliveries** and **Activity → Event history**.

### What connecting does

The first project in an organization creates an internal integration named `BB Foundry <id>` with the `event:read` scope and Issue webhooks pointed at the new webhook. Foundry reads the client secret and installation UUID from the CLI's output, stores the secret in its credential store and enables reception.

- Later projects in the same organization reuse that webhook. Foundry only lists projects and installations (up to 1,000) to find it.
- A disabled webhook is never re-enabled for you, because that would resume delivery for every project on it. Enable it in **Catalog → Integrations**, then connect again.
- Foundry bypasses the Sentry CLI cache so it can see a new installation immediately. If setup fails, Foundry tries to remove only the integration and webhook it just created. Sentry may deny removal even when creation is allowed.
- If Sentry shows the new integration and BB has no webhook, retry **Connect** with the same organization and gateway. Foundry can recover a single active internal integration when the installation, generated name, webhook ID, gateway URL, issue events and read scope match. It leaves disabled or ambiguous matches alone.
- [Sentry hides the client secret after five minutes](https://github.com/getsentry/sentry/blob/master/src/sentry/sentry_apps/api/serializers/sentry_app.py#L233-L247). If Foundry has no saved webhook and the original secret is hidden, **Connect** shows the integration name. **Rotate secret and connect** immediately invalidates the old secret. Confirm only if no other service uses this integration. Foundry checks the installation again and stores the replacement directly. The CLI directs you to the panel for confirmation.
- Setups run one at a time, so concurrent connections to one organization share an integration. Once the integration exists, closing the dialog or interrupting the command does not stop setup.
- Each connected project is saved as a named resource labelled with its slug (up to 80 characters). Connecting again keeps a name you changed.

Use **Catalog → Integrations → Sentry → Advanced configuration** to rename the webhook, remove projects or enter a rotated client secret.

## What is recorded

Only the installation UUID, project ID, issue ID, action and the issue's `lastSeen` are kept. Project and issue IDs must be 1–32 decimal digits. Titles, actors, stack traces and everything else are discarded.

Sentry also sends signed deliveries for other resources, such as `installation`, and for issue actions no trigger can select, such as `assigned`, `archived` and `unresolved`. Foundry acknowledges them with 204 and records them as **ignored**, so Sentry does not retry.

**Deduplication.** Sentry retries can arrive with different whitespace or a new `Request-ID`, so Foundry identifies an occurrence by what happened. `created` is keyed by issue ID. `resolved` is keyed by issue ID and `lastSeen`, so resolving again after a regression counts as a new event. `bb foundry inspect` shows the duplicate count.

## Troubleshooting

A 204 can also mean the event was valid but matched no trigger.

| HTTP status | Check |
| --- | --- |
| 400 | No query string. A text `action`, required fields for `created` and `resolved`, JSON and declared body length. |
| 401 | Client secret and the 64-character hex signature. The gateway must preserve the exact bytes. |
| 408, 413 | The body stalled, exceeded its declared length or exceeded 256 KiB |
| 415 | Send unencoded JSON with the supported media type |
| 500, 503 | Capture failed, or the credential is missing or unreadable. Check BB storage and settings. |

| Setup error | Check |
| --- | --- |
| Sentry CLI not installed | Install it on the BB host, or set **Sentry CLI path** |
| Not signed in, or the token cannot do this | Run `sentry auth login` as an owner or manager. Check `sentry auth status`. |
| Missing scope or HTTP 403 | Check the user’s role and the CLI scopes under [Set up Sentry](#set-up-sentry). |
| Installation list unavailable (HTTP 404) | Check the organization and server in `sentry auth status`. Foundry uses that server for integration requests because regional project endpoints may return 404 for these routes. |
| Incomplete list or unreadable response | Check the CLI version and server compatibility. Foundry stops before creating a duplicate if it cannot verify all installations. |
| Rate limit, timeout or server error | Wait for the rate limit to reset or service to recover. Check connectivity from the BB host. |
| Cleanup unconfirmed | Before retrying, inspect **Custom Integrations** in Sentry for a new **BB Foundry** entry and **Catalog → Integrations** for a disabled webhook. Preserve shared connections. |
| Project not in the organization | Use an ID from `bb foundry sentry projects` |
| Organization slug or project IDs invalid | Use the slug from `bb foundry sentry orgs` and 1–100 numeric project IDs |
| The organization's webhook is disabled | Enable it in **Catalog → Integrations**, then connect again |
| Public gateway origin missing | Set **Public webhook gateway origin** |

## Maintenance

- **Disable delivery:** disable the webhook in BB.
- **Rotate the secret:** rotate it in Sentry under **Settings → Custom Integrations**, then enter the new value in **Advanced configuration**. No reload needed.
- **Delete:** deleting the webhook in BB leaves the integration in Sentry. Delete it there too.
- **Change the gateway origin:** the Sentry integration keeps the old URL. Edit its webhook URL in Sentry.

See Sentry's [Integration Platform](https://docs.sentry.io/integrations/integration-platform/), [webhook requirements](https://docs.sentry.io/integrations/integration-platform/webhooks/) and [issue payloads](https://docs.sentry.io/integrations/integration-platform/webhooks/issues/).
