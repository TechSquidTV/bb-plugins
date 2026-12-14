import type { Access } from "./access";
import { StatusBadge, type Status } from "../shared/status-badge";
import { Button } from "bb-plugins-ui";
import { QueryStatus } from "../shared/query-status";

export function TasksIntegration({ trackers }: Pick<Access, "trackers">) {
  const actions: Status | null = trackers.error
    ? { label: "Actions unavailable", icon: "AlertCircle", tone: "attention" }
    : !trackers.data
      ? null
      : trackers.data.length
        ? { label: "Actions ready", icon: "CircleCheck", tone: "ready" }
        : { label: "No linked tracker", icon: "AlertCircle", tone: "attention" };
  return (
    <>
      <div className="trg-integration-line">
        <h3>Linked trackers</h3>
        {actions && <StatusBadge {...actions} />}
      </div>
      <QueryStatus
        query={trackers}
        loading="Checking…"
        fallback="Could not reach BB Tasks. Check that the plugin is installed."
      />
      <ul className="trg-stack">
        {trackers.data?.map((tracker) => (
          <li key={tracker.id}>
            {tracker.name} <code>{tracker.prefix}</code>
          </li>
        ))}
      </ul>
      <p className="trg-muted">
        Link a tracker to this project in BB Tasks, then check again to create tasks from matches.
      </p>
      <div>
        <Button disabled={trackers.isFetching} onClick={() => void trackers.refetch()}>
          Check again
        </Button>
      </div>
      <div className="trg-integration-line">
        <h3>Task changes</h3>
        <StatusBadge label="Publisher unknown" icon="CircleQuestion" tone="unknown" />
      </div>
      <p className="trg-muted">
        Task changed events require a Tasks build that publishes changes. Foundry cannot detect a publisher.
      </p>
    </>
  );
}
