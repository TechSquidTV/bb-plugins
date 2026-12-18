/**
 * The Sentry dashboard offer in bb's UI: a section on the plugin's settings
 * page, and a one-time tip card once traces reach Sentry. Both open a new
 * thread with a prompt that asks an agent to create the dashboard with the
 * sentry-dashboard skill. The user reads the prompt and sends it.
 */
import {
  experimental_showErrorToast,
  useBbNavigate,
  useRpc,
  useSettings,
  type BbNavigate,
} from "@get-bb/plugin-sdk/app";
import { Button } from "bb-plugins-ui";
import { useEffect, useState } from "react";
import { parseOrganization } from "../links";
import { DASHBOARD_PROMPT, dashboardsUrl } from "../dashboard";
import type { dashboardContract } from "../dashboard-rpc";
import "./dashboard.css";

/** How often an open window asks whether traces have reached Sentry yet. */
const TIP_CHECK_MS = 5 * 60_000;

/** Opens the new-thread screen with the dashboard prompt, in place of any draft there. */
export function openDashboardChat(navigate: Pick<BbNavigate, "toCompose">): void {
  navigate.toCompose({ initialPrompt: DASHBOARD_PROMPT, experimental_replacePrompt: true, focusPrompt: true });
}

/** The organization's dashboards page, or null while the `organization` setting is unset or invalid. */
export function readDashboardsUrl(organization: unknown): string | null {
  const parsed = parseOrganization(typeof organization === "string" ? organization : undefined);
  return parsed.ok ? dashboardsUrl(parsed.base) : null;
}

export function DashboardSettings() {
  const navigate = useBbNavigate();
  const url = readDashboardsUrl(useSettings().values?.["organization"]);
  return (
    <div className="bbui st-dashboard">
      <p className="st-muted">
        A &quot;bb Agents&quot; dashboard charts what this plugin sends: cost, tokens, conversations, turns, tool
        failures, context fullness, rate limits, subagents and workflow runs. An agent creates it with the
        sentry-dashboard skill, which needs the Sentry CLI logged in.
      </p>
      <div className="st-actions">
        <Button tone="primary" onClick={() => openDashboardChat(navigate)}>
          Create dashboard via chat
        </Button>
        {url && <Button onClick={() => navigate.openUrl(url)}>Open dashboards in Sentry</Button>}
      </div>
    </div>
  );
}

export function DashboardTip() {
  const rpc = useRpc<typeof dashboardContract>();
  const navigate = useBbNavigate();
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (show) return;
    let live = true;
    const check = () => {
      rpc.call("dashboard.tip", {}).then(
        (tip) => {
          if (live) setShow(tip.show);
        },
        // The tip is optional: when the check fails, it stays hidden.
        () => undefined,
      );
    };
    check();
    const timer = setInterval(check, TIP_CHECK_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [rpc, show]);

  if (!show) return null;

  const dismiss = () => {
    setShow(false);
    rpc.call("dashboard.dismissTip", {}).catch((error: unknown) => {
      experimental_showErrorToast({ error, fallbackMessage: "Could not save that the tip was dismissed" });
    });
  };

  return (
    <aside className="bbui st-tip" aria-label="Sentry Traces">
      <p className="st-tip-title">Your bb traces are arriving in Sentry</p>
      <p className="st-muted">Create a dashboard for cost, tokens, conversations and tool failures?</p>
      <div className="st-actions">
        <Button
          tone="primary"
          onClick={() => {
            dismiss();
            openDashboardChat(navigate);
          }}
        >
          Create via chat
        </Button>
        <Button tone="ghost" onClick={dismiss}>
          Dismiss
        </Button>
      </div>
    </aside>
  );
}
