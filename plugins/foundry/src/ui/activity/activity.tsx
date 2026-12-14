import { useRpc } from "@get-bb/plugin-sdk/app";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useId, useState, type ReactNode } from "react";
import type { Trigger } from "../../core/model";
import type { managementContract } from "../../management-contract";
import type { TaskPlan } from "../../core/tasks";
import { sourceOf } from "../../core/sources";
import { activityView, type ActivityItem, type Subscription } from "../../core/views";
import { Button } from "bb-plugins-ui";
import { Comparisons, reasons } from "./evidence";
import { CopyId } from "../shared/copy";
import { DisclosureChevron, IconLabel } from "../shared/icon";
import { formatDateTime, Time } from "../shared/time";
import { scheduleWithZone } from "../schedule/cron";
import { Delivery } from "./outcomes";
import { dataRows } from "../triggers/source";
import { pageSize, projectKey, queries } from "../data/queries";
import { LoadMore, useCursorList } from "../shared/cursor-list";
import { QueryStatus } from "../shared/query-status";
import "./activity.css";

function Evidence({ projectId, trigger, item }: { projectId: string; trigger: Trigger; item: ActivityItem }) {
  const rpc = useRpc<typeof managementContract>();
  const evidence = useQuery(
    {
      queryKey: [...projectKey(projectId), "evidence", trigger.id, item.eventId],
      queryFn: () => rpc.call("manage.inspect", { projectId, triggerId: trigger.id, eventId: item.eventId }),
    },
    queries,
  );
  if (evidence.error || !evidence.data)
    return (
      <QueryStatus query={evidence} loading="Loading recorded evidence…" fallback="Could not load recorded evidence." />
    );
  const { event, compared, duplicateCount, firingId, revision } = evidence.data;
  const { subject } = sourceOf(trigger.type);
  return (
    <div className="trg-stack">
      <dl className="trg-facts">
        <dt>Reason</dt>
        <dd>{reasons[evidence.data.reason]}</dd>
        <dt>{subject}</dt>
        <dd>
          <CopyId value={item.subject} label={subject} />
        </dd>
        {event ? (
          <>
            {dataRows(event.type, event.data).map(([label, value]) => (
              <Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </Fragment>
            ))}
            <dt>Occurred</dt>
            <dd>
              <time dateTime={event.occurredAt}>{formatDateTime(event.occurredAt)}</time>
            </dd>
            <dt>Source</dt>
            <dd>
              <code>{event.type}</code>
            </dd>
            <dt>Schema version</dt>
            <dd>{event.schemaVersion}</dd>
          </>
        ) : (
          <>
            <dt>Source evidence</dt>
            <dd>Missing or expired</dd>
          </>
        )}
        <dt>Historical revision</dt>
        <dd>{revision}</dd>
        <dt>Event ID</dt>
        <dd>
          <CopyId value={item.eventId} label="Event ID" />
        </dd>
        <dt>Firing ID</dt>
        <dd>{firingId ? <CopyId value={firingId} label="Firing ID" /> : "No firing recorded"}</dd>
        <dt>Duplicate observations</dt>
        <dd>{duplicateCount}</dd>
      </dl>
      {compared && <Comparisons type={trigger.type} compared={compared} />}
    </div>
  );
}

/** The firing's own facts in a few words. A skip keeps its recorded reason. */
function decisionDetail(item: ActivityItem) {
  if (item.reason !== "matched") return reasons[item.reason];
  if (item.data && "cron" in item.data && "timeZone" in item.data) {
    return scheduleWithZone(item.data.cron, item.data.timeZone);
  }
  return item.data ? Object.values(item.data).join(", ") : "Event data expired";
}

/**
 * One recorded decision. The decision and its task result stay visible. An open review shows inline.
 * Evidence loads only when the row is expanded.
 */
export function ActivityRow({
  trigger,
  item,
  plan,
  paused,
  open,
  onToggle,
  context,
  recordedAt,
  compact = false,
  announce,
}: {
  trigger: Trigger;
  item: ActivityItem;
  plan: TaskPlan | null | undefined;
  paused: boolean;
  open: boolean;
  onToggle: () => void;
  context?: ReactNode;
  recordedAt?: string;
  compact?: boolean;
  announce?: ((message: string) => void) | undefined;
}) {
  const fired = item.reason === "matched";
  const panelId = useId();
  return (
    <li data-reason={item.reason}>
      {context}
      <div className="trg-event-row">
        <button
          className="trg-event-toggle"
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={onToggle}
        >
          <DisclosureChevron />
          <strong>
            <IconLabel name={fired ? "Check" : "Minus"}>{fired ? "Fired" : "Skipped"}</IconLabel>
          </strong>{" "}
          <span className="trg-muted trg-truncate">{decisionDetail(item)}</span>
        </button>
        <Time value={recordedAt ?? item.occurredAt} />
      </div>
      <Delivery compact={compact} trigger={trigger} item={item} plan={plan} paused={paused} announce={announce} />
      {open && (
        <div className="trg-evidence" id={panelId}>
          {recordedAt && (
            <p>
              Recorded <time dateTime={recordedAt}>{formatDateTime(recordedAt)}</time>
            </p>
          )}
          <Evidence projectId={trigger.projectId} trigger={trigger} item={item} />
        </div>
      )}
    </li>
  );
}

/** Why the list is empty. A trigger that cannot record yet points to the next step instead of expired evidence. */
function emptyActivity(trigger: Trigger, view: "decisions" | "firings", paused: boolean) {
  if (trigger.archived) return "No retained activity. Archived triggers record nothing.";
  if (!trigger.enabled)
    return "Nothing recorded while disabled. Use Test to preview a match, then Enable to start recording.";
  if (paused) return "Nothing recorded while Foundry is paused across all projects.";
  return (
    (view === "firings" ? "No firings yet." : "No events yet.") +
    " Matches appear here as events arrive. Older evidence may have expired."
  );
}

export function Activity({
  trigger,
  readers,
  refresh,
  plan,
  paused = false,
}: {
  trigger: Trigger;
  readers: Subscription[];
  refresh: () => void;
  plan?: TaskPlan | null | undefined;
  paused?: boolean | undefined;
}) {
  const { projectId, id: triggerId } = trigger;
  const rpc = useRpc<typeof managementContract>();
  const [view, setView] = useState<"decisions" | "firings">("decisions");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [announcement, announce] = useState("");
  const { query: activity, items } = useCursorList({
    queryKey: [...projectKey(projectId), "activity", triggerId, view],
    fetch: (cursor) => rpc.call("manage.activity", { projectId, triggerId, view, limit: pageSize, ...cursor }),
  });
  const current = readers.filter(({ state }) => state === "active");

  return (
    <div className="trg-stack trg-activity-view">
      <div className="trg-toolbar">
        <select
          aria-label="Activity view"
          value={view}
          onChange={(event) => {
            setView(activityView.parse(event.target.value));
            setExpanded(null);
          }}
        >
          <option value="decisions">All decisions</option>
          <option value="firings">Firings only</option>
        </select>
        <Button tone="ghost" onClick={refresh} disabled={activity.isFetching}>
          <IconLabel name="RotateCcw">Refresh</IconLabel>
        </Button>
      </div>
      <p className="trg-meta trg-readers" aria-label="Current readers">
        {current.length > 0 ? (
          <>
            Read by{" "}
            {current.map(({ pluginId, subscriptionId }) => (
              <CopyId key={subscriptionId} value={pluginId} label="Plugin ID" />
            ))}
          </>
        ) : plan ? (
          "No plugins read these matches."
        ) : (
          "No plugins receive these matches."
        )}
      </p>
      <div role="status" className="trg-sr">
        {announcement}
      </div>
      <QueryStatus query={activity} loading="Loading activity…" fallback="Could not load activity." />
      {activity.isSuccess && !items.length && <p className="trg-empty">{emptyActivity(trigger, view, paused)}</p>}
      <ul className="trg-activity">
        {items.map((item) => {
          const open = expanded === item.eventId;
          return (
            <ActivityRow
              key={item.eventId}
              trigger={trigger}
              item={item}
              plan={plan}
              paused={paused}
              open={open}
              onToggle={() => setExpanded(open ? null : item.eventId)}
              announce={announce}
            />
          );
        })}
      </ul>
      <LoadMore query={activity} />
    </div>
  );
}
