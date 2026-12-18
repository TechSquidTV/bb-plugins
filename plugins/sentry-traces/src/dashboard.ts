/**
 * The "bb Agents" dashboard offer: the prompt that asks an agent to create it
 * with the plugin's sentry-dashboard skill, and where Sentry lists dashboards.
 */

/** What the new-thread screen is filled with. The user reads it and sends it. */
export const DASHBOARD_PROMPT =
  'Create the "bb Agents" dashboard in Sentry for my bb agent traces with the sentry-dashboard skill. ' +
  "Use `bb sentry-traces status` to find the Sentry project the Sentry Traces plugin sends to, " +
  "and ask me before you replace an existing dashboard.";

/** Sentry's list of the organization's dashboards. */
export function dashboardsUrl(base: string): string {
  return `${base}/dashboards/`;
}
