# Using Foundry in BB

Open **Foundry** from the factory icon in the navigation rail. Start in [Workers](workers.md) to create and search worker cards, change the primary worker in **Factory settings** or choose **Run worker** from a thread menu, then use **Automations**, **Catalog** and **Activity**. The gear opens [Settings](#settings). In BB's command palette, search for **Foundry** to find a trigger by name, open the review inbox, create a trigger or browse the catalog.

## Automations

Each rule in **Automations** is a trigger. The list shows triggers from **All projects**, grouped by project, with each trigger's state, effect and last firing. Search by name and filter by project, status and source. Names are unique only within a project, so check the project before acting on a trigger.

Open a trigger to see a summary of **When** and **Then** above three tabs: **Activity**, **Test** and **Subscribers**. IDs, revisions and raw conditions are under **Details**. **Back to Automations** restores your search, filters and scroll position.

From a trigger's **More actions** menu:

- **Duplicate** opens a new disabled draft with the same definition and task settings. The copy needs its own activation and has no history, grants or catalog pin.
- **Archive** disables the trigger, stops capture and suspends reads. Use **View archived triggers** below the list to restore it. A restored trigger stays disabled. Enabling the same revision again resumes its existing grants.

## Create or edit a trigger

Choose **New trigger**, pick a [Catalog](#catalog) template, or use **Create with agent** to load a project-scoped prompt into BB's composer. Review that prompt before sending it.

1. **Project.** Choose one BB project. Switching projects keeps your task text but clears project-specific choices: tracker, reference, watched task and webhook.
2. **When.** Choose the event and its conditions. The list shows built-in events and events this project has connected. **Browse integrations** sets up another event without leaving the draft.
   - Thread events filter by provider. Search installed providers by name or enter an exact ID.
   - Webhook events use one [resource picker](#connect-a-webhook-resource) that sets the repository, Sentry project or event name together with its webhook.
   - Schedules show the next five runs. See [schedules](schedule.md).
3. **Then.** Choose what happens on a match. See [task actions](tasks.md).
4. **Name.** The suggested name follows your choices until you edit it. The friendly name is separate from the fixed CLI name shown under **Advanced** or **Details**.
5. **Save.** Every save creates a disabled revision. Editing an enabled trigger previews the changed conditions and lists grants that the new revision will suspend.

Invalid fields show their own message. Foundry asks before you leave a modified draft within the panel, and keeps the draft when you visit Settings and come back. Closing BB, reloading or switching to another BB destination discards it without asking.

### Connect a webhook resource

The picker lists the repositories, Sentry projects or event names that a webhook allows in the selected project. Choosing one binds the trigger to that resource and its webhook. A disabled webhook can be saved but blocks activation.

To add a resource, choose **Connect a repository** (or **Connect a Sentry project**). The dialog saves on its own, even if you cancel the draft:

- **New webhook** creates a disabled webhook for one resource.
- **Existing webhook** adds the resource to a webhook for the same provider. An enabled webhook accepts it immediately.
- The finish step shows the endpoint, provider instructions and **Enable reception**. **Finish later** leaves the webhook disabled.

For a new integration, enter the [gateway](webhooks.md) HTTPS origin in the dialog if the host has none configured. Sentry uses the [Sentry CLI](sentry.md) instead of a copied secret. Manage multiple scopes, other projects, rotation and removal in **Catalog → Integrations**.

## Test

**Test** runs the production matcher against a generated sample or a retained event. It shows expected and actual values, whether the conditions match, whether the trigger is live, the reason and which plugins would receive the firing. A disabled draft can match.

Test records nothing, grants nothing and advances no cursor. **Source outputs** lists every variable for the event. Copy a token or insert it into the task title or description. Inserting into a record-only trigger opens a new task draft.

Enable is a separate action. Enabling a revision with an automatic task plan or an agent asks you to approve those first.

## Activity and review

**Activity → Worker runs** shows worker requests awaiting approval and past runs.

**Activity → Event history** shows recorded decisions, grouped by recording day. Filter by project, source and outcome. **Clear filters** keeps the selected project. Expand a row for the original event time, the trigger revision that evaluated it, each compared field, the duplicate count and the firing ID. Choose the trigger name to see its current definition.

| Filter | Shows |
| --- | --- |
| **Needs attention** | Blocked tasks, uncertain task or agent results, and created tasks whose planned agent did not start |
| **Awaiting review** | Proposed tasks, opened inline |
| **Delivery pending** | Queued or in-flight task creation and agent starts |
| **Recorded only** | Firings with no task plan |

A trigger's own **Activity** tab shows all decisions by default and can switch to firings only.

### Review proposals

For each proposal:

- **Create task** sends it to Tasks immediately.
- **Edit before creating** changes the title and Markdown for this one firing.
- **Dismiss** closes it permanently after confirmation, without creating a task.

Outside the inbox, choose **Review task** on a row. Reviews on a paused installation are read-only. When a result is uncertain, check Tasks before acting again.

The Activity badge counts proposals across all sources in the selected project scope. The inbox count also applies the source filter. **Refresh** updates both. The bell turns on in-panel alerts for new proposals while the panel stays open. Nothing is sent outside the panel.

## Subscribers

**Subscribers** lists the plugins that can read this trigger's firings: plugin ID, granted revision, active or suspended state and last successful read. With no subscribers, the trigger keeps history only.

To grant access, choose an installed plugin, review the project, fields and starting position, then confirm. Access starts with the next firing and covers only that revision. Editing a trigger never renews grants. Revoking stops future reads but cannot recall data the plugin has already read. See the [reader contract](trigger-contract.md).

## Catalog

The **Templates** tab lists trigger templates. Filter by integration, BB threads or schedule. Each card shows the event, the proposed task and whether the template suggests running an agent. After you choose a project, the card shows whether that project can receive the event.

Choosing a template opens the normal editor with editable defaults:

- Every template includes a task. A template that suggests an agent needs a preset, or switch to **Leave unassigned**. No template selects a preset.
- Schedules start in this device's time zone and show the next five runs.
- Saving pins the template version and creates a disabled draft with no grants. Later catalog changes never touch existing triggers.

The weekly maintenance template describes which Dependabot and Renovate changes to merge. Creating its task grants no permission to run an agent or merge anything.

**Integrations** lists providers for a selected project. Open one to manage connections, see supported events and browse related templates. **Advanced configuration** covers endpoints, credentials and delivery history shared across projects. Review the affected projects before changing shared access.

If a webhook status check fails, cached results are marked stale. For a signed delivery that failed processing, check the event format on HTTP 400 and the Foundry service on HTTP 500 before redelivering.

## Settings

Settings is a page in BB's native plugin settings with three groups:

- **Integrations** summarizes enabled webhooks across projects and links to the catalog.
- **Recording** shows and changes the global pause. Pause stops matching in every project, suspends reads and cancels unsent task actions. Skipped events never replay. Unread older matches may remain.
- **Data and access** shows retention limits, recorded event fields, exclusions and what Tasks receives.

Gateway origin and Sentry CLI path are also set here. See [webhooks](webhooks.md) and [Sentry](sentry.md).
