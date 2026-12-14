/** Every expected failure. The CLI prints message and hint. The RPC refuses with kind and code. The UI shows message. */
export const errors = {
  invalid_machine_inputs: {
    kind: "invalid",
    message: "Machine inputs do not match the provider’s JSON schema.",
    hint: "Check required machine inputs and value types.",
  },
  invalid_workspace_inputs: {
    kind: "invalid",
    message: "Workspace inputs do not match the provider’s JSON schema.",
    hint: "Check required workspace inputs and value types.",
  },
  destination_unavailable: {
    kind: "invalid",
    message: "Check the machine connection, project source and environment provider. Review the destination again.",
    hint: "Select a connected machine and compatible workspace. New machines require --provision.",
  },
  factory_automation_limit: {
    kind: "invalid",
    message: "Factory exports support up to 100 automations.",
    hint: "Disconnect excess worker bindings before exporting.",
  },
  factory_file_size: {
    kind: "invalid",
    message: "Factory files must fit in 64 KiB each, including metadata.",
    hint: "Shorten the instructions or reduce the number of references.",
  },
  request_conflict: {
    kind: "conflict",
    message: "This request ID belongs to another invocation. Review Activity before starting a new request.",
    hint: "Retry with the original inputs or use a new UUID for new work.",
  },
  factory_changed: {
    kind: "conflict",
    message: "The repository factory changed. Review .foundry before continuing.",
    hint: "Preview the repository changes and approve the new revision.",
  },
  unsupported_factory: {
    kind: "invalid",
    message: "Unsupported OFS tree. Check version, harness, worker paths and the single foreman requirement.",
    hint: "Check the supported OFS subset and project source.",
  },
  invalid_worker_request: {
    kind: "invalid",
    message: "This worker request is incomplete or malformed.",
    hint: "Pass a UUID as --id, a positive --revision and a non-empty --request.",
  },
  unavailable_worker: {
    kind: "invalid",
    message: "Worker, model, permission or event is unavailable. Refresh and review the selection.",
    hint: "Check the worker and project settings.",
  },
  unmapped_filter: {
    kind: "invalid",
    message: "This webhook does not map every filtered field.",
    hint: "Clear filters for unmapped fields or select a webhook that supplies them.",
  },
  bearer_review: {
    kind: "invalid",
    message: "Bearer webhooks require manual task review.",
    hint: "Use a review plan or a signed webhook.",
  },
  webhook_limit: {
    kind: "invalid",
    message: "This installation has 100 webhooks.",
    hint: "Remove an unused webhook first.",
  },
  webhook_required: {
    kind: "invalid",
    message: "Choose a webhook that allows this project and resource. Enable it before activating the trigger.",
    hint: "Check Catalog → Integrations and pass --webhook <id>.",
  },
  webhook_in_use: {
    kind: "conflict",
    message: "Disable this webhook and detach all current triggers before deleting it.",
    hint: "Check archived triggers too.",
  },
  sentry_cli_missing: {
    kind: "invalid",
    message: "The Sentry CLI is not installed on the BB host.",
    hint: "Install it with `curl https://cli.sentry.dev/install -fsS | bash`, or set Sentry CLI path in Foundry settings.",
  },
  sentry_auth_required: {
    kind: "invalid",
    message: "The Sentry CLI is not signed in, or its token cannot do this.",
    hint: "Run `sentry auth login` on the BB host as an organization owner or manager. Organization tokens cannot create integrations.",
  },
  sentry_scope_required: {
    kind: "invalid",
    message: "The Sentry CLI can read this project but lacks permission to create an integration.",
    hint: 'Even owners need org:write or org:admin. To keep your current scopes and add org:write, run this on the BB host with jq installed, approve access, then retry. `scopes=$(sentry api / | jq -er \'.auth.scopes | join(",")\') && sentry auth refresh --scope "$scopes,org:write"`',
  },
  sentry_host: {
    kind: "invalid",
    message: "The Sentry CLI credentials do not match the server.",
    hint: "Check the server shown by `sentry auth status` on the BB host. Sign in to the server that owns this organization.",
  },
  sentry_timeout: {
    kind: "invalid",
    message: "The Sentry request timed out.",
    hint: "Check connectivity from the BB host to Sentry. Wait for the service to respond before trying again.",
  },
  sentry_rate_limited: {
    kind: "invalid",
    message: "Sentry is limiting requests from this account.",
    hint: "Wait for the rate limit to reset before trying again.",
  },
  sentry_denied: {
    kind: "invalid",
    message: "Sentry denied access (HTTP 403).",
    hint: "Check the selected organization and the signed-in user’s role and token scopes. Creating an integration requires an owner or manager with org:write or org:admin.",
  },
  sentry_unavailable: {
    kind: "invalid",
    message: "Sentry returned a server error.",
    hint: "Check Sentry’s service status and retry when it recovers.",
  },
  sentry_invalid_response: {
    kind: "invalid",
    message: "Foundry could not read the Sentry CLI response.",
    hint: "Check `sentry --version` on the BB host and update the CLI. Confirm that Foundry settings point to the sentry executable.",
  },
  sentry_installations_unavailable: {
    kind: "invalid",
    message: "Sentry could not find the organization’s integration list (HTTP 404).",
    hint: "Check the organization and server with `sentry auth status` on the BB host. Confirm that this server supports internal integrations.",
  },
  sentry_list_incomplete: {
    kind: "invalid",
    message: "Foundry could not verify the full list of Sentry integrations.",
    hint: "Check the organization’s Custom Integrations and Sentry CLI version. Foundry needs a complete list to avoid creating duplicates.",
  },
  sentry_create_rejected: {
    kind: "invalid",
    message: "Sentry rejected the new internal integration.",
    hint: "Check the public HTTPS webhook gateway in Foundry settings and the organization’s integration restrictions.",
  },
  sentry_installation_missing: {
    kind: "invalid",
    message: "Sentry created the integration but did not list its installation.",
    hint: "Foundry removed the new integration. Check that this organization allows internal integrations before trying again.",
  },
  sentry_secret_hidden: {
    kind: "conflict",
    message: "Sentry no longer shows the signing secret for the existing Foundry integration.",
    hint: "Open Catalog → Integrations → Sentry and choose Connect a Sentry project to review secret rotation.",
  },
  sentry_rotation_unconfirmed: {
    kind: "conflict",
    message: "Sentry may have rotated the secret, but Foundry did not receive a usable replacement.",
    hint: "Check the integration in Sentry before retrying. The previous secret may already be invalid.",
  },
  sentry_recovery_conflict: {
    kind: "conflict",
    message: "Foundry could not safely reuse an existing Sentry integration.",
    hint: "Check Custom Integrations in Sentry for multiple BB Foundry entries, disabled delivery or a changed webhook URL. Compare them with Catalog → Integrations. No integration was created or removed.",
  },
  sentry_cleanup_failed: {
    kind: "invalid",
    message: "Foundry could not confirm cleanup after Sentry setup failed.",
    hint: "Before retrying, check Custom Integrations in Sentry for a new BB Foundry entry and Catalog → Integrations for a disabled webhook. Keep any connections already used by other projects.",
  },
  sentry_no_organizations: {
    kind: "invalid",
    message: "The Sentry CLI returned no organizations.",
    hint: "Run `sentry org list` on the BB host. Check the signed-in account and its organization membership, then check again.",
  },
  sentry_request_failed: {
    kind: "invalid",
    message: "Sentry refused the request or did not answer.",
    hint: "Run `sentry auth status` on the BB host. Check connectivity and the signed-in user’s access to the organization, then retry.",
  },
  sentry_project_not_found: {
    kind: "not_found",
    message: "This Sentry project is not in the organization, or the CLI cannot see it.",
    hint: "Run `bb foundry sentry projects --organization <slug>` and choose a listed project ID.",
  },
  sentry_input_invalid: {
    kind: "invalid",
    message: "Enter a Sentry organization slug and 1–100 numeric Sentry project IDs.",
    hint: "Run `bb foundry sentry orgs` and `bb foundry sentry projects --organization <slug>`.",
  },
  sentry_webhook_disabled: {
    kind: "invalid",
    message: "This organization's Sentry webhook is disabled, so connecting would not deliver events.",
    hint: "Enable it in Catalog → Integrations, then connect again.",
  },
  webhook_scope_limit: {
    kind: "invalid",
    message: "This webhook already allows 100 project and resource pairs.",
    hint: "Remove access it no longer needs in Catalog → Integrations.",
  },
  webhook_origin_changed: {
    kind: "conflict",
    message: "The webhook gateway changed during setup.",
    hint: "Check the configured origin and try again.",
  },
  webhook_origin_required: {
    kind: "invalid",
    message: "Set the public webhook gateway origin first, so Sentry knows where to send events.",
    hint: "Set Public webhook gateway origin in Foundry settings. See docs/webhooks.md.",
  },
  credential_reused: {
    kind: "invalid",
    message: "Use a different signing secret for each webhook.",
    hint: "Generate a unique signing secret.",
  },
  trigger_archived: {
    kind: "conflict",
    message: "Restore the archived trigger first.",
    hint: "Restore the trigger before enabling or editing it.",
  },
  resource_limit: {
    kind: "invalid",
    message: "This project has 100 saved resources for this source.",
    hint: "Remove a saved resource before adding another.",
  },
  invalid_template: {
    kind: "invalid",
    message: "Check the task title and variables for this event.",
    hint: "Choose a field from Insert variable or use a single-line title without variables.",
  },
  tasks_unavailable: {
    kind: "invalid",
    message: "The Tasks plugin did not answer or refused the request.",
    hint: "Check that the Tasks plugin is installed and enabled, then retry.",
  },
  invalid_task_plan: {
    kind: "invalid",
    message: "Invalid Tasks plan JSON.",
    hint: "Pass a plan with trackerId, reference, title, instructions, status and mode. See the Foundry skill.",
  },
  invalid_task_search: {
    kind: "invalid",
    message: "Invalid Tasks search.",
    hint: "Pass a tracker ID from `bb foundry tasks projects`, a query of up to 128 characters and an unchanged cursor.",
  },
  tracker_not_linked: {
    kind: "invalid",
    message: "This Tasks tracker is not linked to the project.",
    hint: "Run `bb foundry tasks projects` and choose a listed tracker.",
  },
  task_not_found: {
    kind: "not_found",
    message: "The task is missing, changed key or left the linked tracker.",
    hint: "Run `bb foundry tasks search` and choose the task again.",
  },
  task_not_ready: {
    kind: "conflict",
    message: "Only backlog and todo tasks can be dispatched.",
    hint: "Move the task back to backlog or todo in Tasks, or start it there.",
  },
  preset_changed: {
    kind: "conflict",
    message: "The preset changed or was removed since you reviewed it.",
    hint: "Run `bb foundry tasks presets` and review the current fingerprint.",
  },
  agent_loop: {
    kind: "invalid",
    message: "Thread events cannot start agents automatically.",
    hint: "Leave the task unassigned to prevent agent threads from triggering more work.",
  },
  agent_confirmation: {
    kind: "invalid",
    message: "Confirm automatic agent runs for this revision.",
    hint: "Review the preset and pass --confirm-agent with --confirm-automatic.",
  },
  task_confirmation: {
    kind: "invalid",
    message: "Review and confirm the task action first.",
    hint: "Check the plan and explicitly approve this operation.",
  },
  task_ineligible: {
    kind: "conflict",
    message: "This firing is no longer eligible for the requested action.",
    hint: "Check the current revision, pause state, retained event and task receipt.",
  },
  project_required: {
    kind: "invalid",
    message: "No BB project was specified or inferred.",
    hint: "Pass --project <project-id>.",
  },
  project_not_found: { kind: "not_found", message: "This project is unavailable.", hint: "Check the BB project ID." },
  trigger_not_found: {
    kind: "not_found",
    message: "Trigger not found in this project.",
    hint: "Run `bb foundry list` in the same project.",
  },
  event_not_found: {
    kind: "not_found",
    message: "The event is missing, expired or from another source.",
    hint: "Run `bb foundry events <trigger>` to find retained events, or test with --sample.",
  },
  subscription_not_found: {
    kind: "not_found",
    message: "This grant is no longer available.",
    hint: "Run `bb foundry show <trigger>` to list its subscriptions.",
  },
  recipient_not_installed: {
    kind: "not_found",
    message: "The recipient plugin is not installed.",
    hint: "Run `bb plugin list` and pass an installed plugin ID.",
  },
  unsupported_event_type: {
    kind: "invalid",
    message: "Unsupported event type.",
    hint: "Run `bb foundry sources` for supported event types.",
  },
  invalid_config: {
    kind: "invalid",
    message: "The trigger conditions are invalid for this source.",
    hint: "Run `bb foundry describe <type>` for fields and allowed values.",
  },
  invalid_schedule: {
    kind: "invalid",
    message: "Check the five cron fields and IANA time zone.",
    hint: "Run `bb foundry schedule --cron '<expr>' --time-zone <zone>` to preview runs.",
  },
  invalid_name: {
    kind: "invalid",
    message: "Invalid trigger name.",
    hint: "Use 1–64 lowercase letters, digits or hyphens, starting with a letter.",
  },
  invalid_cursor: {
    kind: "invalid",
    message: "The cursor is invalid for this page.",
    hint: "Restart paging without --cursor.",
  },
  revision_conflict: {
    kind: "conflict",
    message: "The trigger revision changed. Reload the current revision to continue.",
    hint: "Run `bb foundry show <trigger>` for the current revision and retry.",
  },
  grants_changed: {
    kind: "conflict",
    message: "The grants changed. Reload to review the current list.",
    hint: "Run `bb foundry show <trigger>` and review its consumers.",
  },
  trigger_name_conflict: {
    kind: "conflict",
    message: "A trigger with that name already exists with different conditions.",
    hint: "Choose another name, or run `bb foundry edit` with the current revision.",
  },
  plan_conflict: {
    kind: "conflict",
    message: "This trigger revision already has a different task plan.",
    hint: "Run `bb foundry show <trigger>` and edit the current revision to change its plan.",
  },
  trigger_in_use: {
    kind: "conflict",
    message: "Only a disabled draft with no grants or retained firings can be discarded.",
    hint: "Run `bb foundry disable <trigger>` to stop future matching.",
  },
  template_changed: {
    kind: "conflict",
    message: "This template version is unavailable. Review the current catalog.",
    hint: "Run `bb foundry catalog` for current template versions.",
  },
} as const;

export type ErrorCode = keyof typeof errors;

export class TriggerError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
    this.name = "TriggerError";
  }
}

export function isErrorCode(value: string): value is ErrorCode {
  return Object.hasOwn(errors, value);
}
