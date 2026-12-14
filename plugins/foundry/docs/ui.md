# UI conventions

Rules for contributors changing the Foundry panel and settings. For what the UI does from a user's point of view, see [Using Foundry in BB](guide.md).

## Code layout

The app entry is `src/app.tsx`. UI code lives in `src/ui`, one directory per feature.

| Directory | Contents |
| --- | --- |
| `data` | Queries, routes and palette commands |
| `shared` | Foundry primitives used by several features: pickers, copy controls, query status. Buttons, dialogs and theme tokens come from the workspace `bb-plugins-ui` package. |
| `workers` | Worker library, editor, run dialog and the thread slots |
| `triggers` | Panel, list, detail, Test tab and subscribers |
| `triggers/form` | The trigger form. Draft state in `useTriggerDraft`, save checks in the pure `validateDraft`, the When clause in `WhenClause`. |
| `tasks/template` | Template field and variable menu |
| `schedule` | `cron.ts` and `zones.ts` hold pure schedule text and time zone helpers |
| `webhooks` | `OriginPicker` (`origin.tsx`), `ConnectDialog`, `EndpointSetup`, `ResourceFields` (`resource-fields.tsx`), `WebhookFilters` (`webhook-filters.tsx`), `SentryConnect` (`sentry-connect.tsx`) |
| `activity`, `catalog`, `integrations`, `settings` | Their own features |

Each feature has one stylesheet named after its directory. `shared/shared.css` imports the `bb-plugins-ui` stylesheet for theme tokens (`--bbui-*`), then holds shared rules. Each root element carries the `bbui` class. A module imports the stylesheet whose classes it renders. Only the panel imports `triggers/triggers.css`, after the features it renders, so panel-wide rules win ties. Keep that order when moving rules.

Use `trg-stack` and `trg-actions` for layout in every feature. `workers/workers.css` adds only worker-specific rules, such as `fd-form` on a stack that holds worker fields. Output placed in a host slot outside the panel, such as a thread info row, is wrapped in `bbui trg-host-slot`, which carries the tokens and keeps the host's layout and type.

Report a failed call with `Failure` or `QueryStatus`, and a problem in the UI's own words with `Problem`. Keep a bare `role="alert"` paragraph for a warning about what an action will do. Use `--bbui-*` tokens for colour. Worker identity tints are the one local palette, each with a light and a dark value.

## Placement

- One navigation rail destination with the factory icon, through `app.slots.navPanel` with path `manage`. Keep BB's header and sidebar.
- **Workers**, **Automations**, **Catalog** and **Activity** in one panel. Use **Automations** for the tab and **trigger** for each rule. Use **thread** for a BB conversation. No duplicate page heading, overview cards or second navigation tree.
- Settings on BB's native plugin settings page (`/settings/plugins/foundry`) through `app.slots.settingsSection`, opened with `navigate.experimental_toSettings()`. No modal or inline accordion. Settings works without a selected project or trigger, and Back returns to the prior trigger and tab. No placeholders for future integrations.
- Use the SDK navigator for project, trigger, tab and catalog template links, with Back and Forward.

## Visual style

- Check the pinned BB SDK for a host-owned control before adding a custom widget. Verify host menus in a live app because native modal dialogs block document-level popovers.

- Compact native BB typography, icons and theme variables. Must work in light and dark themes, at 360 px and desktop widths. Narrow panels stack row columns.
- A subtle tint and leading rule mark the selected row.
- Status always has a label, not just an icon.
- The primary accent is for **New trigger**, form submission and **Enable** on a disabled trigger. Red is only for errors and destructive confirmations.
- Relative dates with the exact time available. IDs in monospace with a copy control.
- Use the BB provider/model picker for worker configuration. Use dialogs for repository actions and the shared plus/minus Disclosure button for optional inline content.
- Separate related metadata into elements with spacing. Avoid strings of middle dots.

## Behavior

**Loading and navigation**

- Open on **All projects**. Honor project-specific links and never silently pick the first project. A view that needs one project, such as worker runs or factory settings, starts on the open project or asks for a choice.
- Search a list once typing settles, and keep the current rows in place while the next result loads.
- Clear stale detail and pending data when switching projects. Distinguish loading, fetch failure with Retry, missing trigger, filtered-out list and empty project.
- **Back to Automations** restores search, filters, folded groups, selection, scroll and focus. Returning to the catalog restores its search and focuses the originating action.
- Refresh after changes, on focus and on request. Never poll.

**Forms**

- Keep Save visible. Show errors beside the affected control with `aria-invalid` and `aria-describedby`, and focus the first invalid field after a save attempt.
- Disable Save only while a schedule preview is loading or a save is in flight.
- Confirm before leaving a modified draft within the panel, including Back and Forward. Keep the draft across the Settings round trip, however long it takes, together with the revision it was written against. The kept draft lives in `shared/settings-handoff.ts`, outside the query cache.
- Send the displayed revision with edits. On conflict, offer to reload without overwriting local input, including a webhook chosen in the draft.
- The integration editor and connect dialogs also confirm before discarding setup, on Cancel and on Escape. An untouched form closes at once. If a generated secret was never copied, the first **Save webhook** warns and saves nothing; a second Save goes ahead.
- A webhook save that removes existing access asks first, naming the access removed and the linked triggers in those projects. A refused save shows the message for its error code. Only the code leaves the write, so the request and secret stay out of state and caches.
- A picker inside a wrapping `<label>` cancels the click on its options, so the label does not reopen the list.

**Safety**

- Test, Enable and grant are separate explicit actions. Preview never records, grants or advances a cursor.
- Approve automatic task creation and agents at activation. Manual agent starts need their own confirmation.
- Show current readers separately from historical facts. Never infer completion from a firing. Make missing or expired evidence explicit.
- Never silently rebind an existing trigger or renew grants.
- Keep all actions keyboard accessible, label icon buttons and announce mutation results.

## Webhook resource picker

`OriginPicker` lists resources a webhook allows for the selected project and event type. Choosing one sets the trigger's resource IDs and webhook together. Only explicitly saved names label options.

- A fresh draft takes the project's only connected resource. Edits, duplicates, the Settings round trip and older unbound triggers keep their binding.
- A binding no webhook allows any more stays visible as an unlisted choice and blocks saving.
- A disabled webhook can be saved but blocks activation.
- The form no longer accepts typed IDs. `ConnectDialog` connects exactly one resource, saves on its own and survives a cancelled draft. Adding to an existing webhook changes nothing until **Add access**, refuses a webhook that is mid-rotation, and on failure reloads and waits for confirmation instead of retrying. An already-allowed resource is bound without a write.
- The finish step reuses `EndpointSetup` from the integration's advanced configuration.

### Resource entry

`ResourceFields` is used by `ConnectDialog`. It calls `resources.list` for the project and source when the dialog opens and on panel focus. The server returns up to 100 results: saved names first, sorted by label, then suggestions from the project's current triggers labelled with the first trigger name. Other projects' resources never appear.

| Source | Resource | Config keys |
| --- | --- | --- |
| `github.issue` | Repository | `repositoryId` |
| `sentry.issue` | Sentry project | `installationId`, `sentryProjectId` |
| `custom.webhook` | Event | `eventName` |

For GitHub, `discovery.get` can supply `owner/repo` from the project's remote. A matching saved label offers its ID for confirmation. Otherwise the field shows `gh api repos/OWNER/REPO --jq .id` to copy. Foundry never runs it. The picker switches to manual entry when nothing is saved, discovery fails or the IDs match no saved resource.

Pasting a GitHub repository or issue URL into the search finds a saved `owner/repo`. ID fields extract IDs from recognised links during the paste event, without reading the clipboard otherwise or storing the text:

| Field | Recognised paste |
| --- | --- |
| Repository ID | `https://api.github.com/repositories/<id>` |
| Author ID | `https://avatars.githubusercontent.com/u/<id>` or `https://api.github.com/user/<id>` |

`WebhookFilters` sets event conditions: a required action and, for GitHub, an optional author. An empty author matches anyone.

`SentryConnect` replaces the webhook form for Sentry. It lists organizations and projects through the Sentry CLI, marks projects already connected, and cannot be closed while **Connect** runs. CLI problems show the shared error message, the fixing command and **Check again**. Sentry IDs are never typed, so saved Sentry projects have no add form.

## Catalog rules

- Every listed template includes an editable task. Templates that suggest an agent need a preset or a switch to unassigned.
- Each template pins its version. Increment a bundled template's version whenever its definition changes. An unavailable version requires a fresh review.
- Templates open the normal creation form with editable defaults and no grants. Saving never changes an existing trigger.
- New schedules use the local time zone, saved ones keep theirs, and the five-run preview refreshes on every change.

## Acceptance

- Build against the installed SDK with BB's host controls, vendored UI primitives and navigation. Match the BB Tasks and Automations panels.
- Load list summaries with bounded, grouped queries, never per-row RPC. Never sort or search only the first page. Show last firing times from stored data only.
- Cover the user journeys with SDK host and component tests: project changes, stale revisions, pause, revocation, zero subscribers and an empty project.
- Test Settings opened directly and from the panel, confirming and cancelling global pause, and returning without losing selection.
- Run `pnpm check` and `pnpm build`, verify the rendered UI, and update the README, [guide](guide.md) and [skill](../skills/foundry/SKILL.md).
