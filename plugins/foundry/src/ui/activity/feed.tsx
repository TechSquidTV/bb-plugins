import { useRpc } from "@get-bb/plugin-sdk/app";
import { useId, useRef, useState } from "react";
import type { Trigger } from "../../core/model";
import { sourceOf } from "../../core/sources";
import { SourceFilter, SourceIcon } from "../triggers/source";
import { feedFilter, type FeedFilter } from "../../core/views";
import { ActivityRow } from "./activity";
import { Button } from "bb-plugins-ui";
import { IconLabel } from "../shared/icon";
import { ProjectSelect } from "../shared/project-select";
import type { managementContract } from "../../management-contract";
import { pageSize, projectKey, type Project } from "../data/queries";
import { LoadMore, useCursorList } from "../shared/cursor-list";
import { QueryStatus } from "../shared/query-status";
import { triggerTitle } from "../triggers/trigger-state";
import { useOpenSettings } from "../shared/settings-handoff";
import "./feed.css";

type Outcome = FeedFilter["outcome"];
const outcomeLabels: Record<Outcome, string> = {
  all: "All outcomes",
  review: "Awaiting review",
  fired: "Fired",
  skipped: "Skipped",
  created: "Task created",
  pending: "Delivery pending",
  started: "Agent started",
  uncertain: "Outcome unknown",
  recorded: "Recorded only",
  blocked: "Needs attention",
  dismissed: "Dismissed",
};
const emptyText: Record<Outcome, string> = {
  all: "No retained activity.",
  review: "Nothing awaits your review.",
  fired: "No retained firings.",
  skipped: "No retained skips.",
  created: "No created tasks.",
  blocked: "No deliveries need attention.",
  pending: "No pending deliveries.",
  started: "No agent starts.",
  uncertain: "No uncertain results.",
  recorded: "No record-only matches.",
  dismissed: "No dismissed reviews.",
};

/** Recorded decisions across projects. Every page is refetched together, so the first carries pause and pending state. */
export function useFeedPages(filter: FeedFilter, enabled = true) {
  const rpc = useRpc<typeof managementContract>();
  const { projectId, type, outcome } = filter;
  const { query, items } = useCursorList({
    enabled,
    queryKey: [...projectKey(projectId), "feed", filter],
    fetch: (cursor) =>
      rpc.call("feed.list", { projectId, outcome, limit: pageSize, ...(type ? { type } : {}), ...cursor }),
  });
  return { feed: query, rows: items, head: query.data?.pages[0] };
}

function localDate(day: number) {
  const date = new Date(day);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

function startOfDay(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
}

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const yearFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
function dayLabel(day: number, today: number) {
  const days = Math.round((today - day) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const date = new Date(day);
  return (date.getFullYear() === new Date(today).getFullYear() ? dayFormat : yearFormat).format(date);
}

/** Consecutive rows recorded on the same local day. The feed arrives newest first. */
function groupByDay<T extends { recordedAt: string }>(rows: T[]) {
  const groups: { day: number; rows: T[] }[] = [];
  for (const row of rows) {
    const day = startOfDay(new Date(row.recordedAt));
    const last = groups.at(-1);
    if (last?.day === day) last.rows.push(row);
    else groups.push({ day, rows: [row] });
  }
  return groups;
}

function isOutcome(value: string): value is Outcome {
  return feedFilter.shape.outcome.safeParse(value).success;
}

/**
 * Newest decisions first. The review inbox opens proposals inline. Other views keep
 * them folded so a backlog of reviews does not hide failed deliveries.
 */
export function Feed({
  projects,
  filter,
  onFilter,
  openTrigger,
}: {
  projects: Project[];
  filter: FeedFilter;
  onFilter: (filter: FeedFilter) => void;
  openTrigger: (trigger: Trigger) => void;
}) {
  const { feed, rows, head } = useFeedPages(filter);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [announcement, announce] = useState("");
  const base = useId();
  const openSettings = useOpenSettings();
  const outcomeRef = useRef<HTMLSelectElement>(null);
  function onResult(message: string) {
    announce(message);
    // The reviewed row drops out of these filters after a mutation.
    if (filter.outcome === "review" || filter.outcome === "blocked") outcomeRef.current?.focus();
  }
  const names = new Map(projects.map(({ id, name }) => [id, name]));
  const paused = head?.paused ?? false;
  const filtered = filter.type || filter.outcome !== "all";
  const today = startOfDay(new Date());
  const keyed = rows.map((row) => ({ ...row, key: `${row.trigger.id}:${row.item.eventId}` }));

  return (
    <div className="trg-feed">
      <div className="trg-feed-tools">
        <div className="trg-feed-filters" role="group" aria-label="Filter activity">
          <ProjectSelect
            filter
            label="Filter by project"
            projects={projects}
            value={filter.projectId ?? ""}
            onChange={(id) => onFilter({ ...filter, projectId: id || null })}
          />
          <SourceFilter
            value={filter.type}
            onChange={(type) =>
              onFilter({ projectId: filter.projectId, outcome: filter.outcome, ...(type ? { type } : {}) })
            }
          />
          <select
            ref={outcomeRef}
            aria-label="Outcome"
            value={filter.outcome}
            onChange={(event) => {
              if (isOutcome(event.target.value)) onFilter({ ...filter, outcome: event.target.value });
            }}
          >
            {feedFilter.shape.outcome.options.map((outcome) => (
              <option key={outcome} value={outcome}>
                {outcomeLabels[outcome]}
              </option>
            ))}
          </select>
          <Button
            tone="ghost"
            aria-label="Refresh"
            title="Refresh"
            onClick={() => {
              void feed.refetch();
            }}
            disabled={feed.isFetching}
          >
            <IconLabel name="RotateCcw">
              <span>Refresh</span>
            </IconLabel>
          </Button>
        </div>
        <div className="trg-feed-queues" role="group" aria-label="Activity shortcuts">
          {(["blocked", "review"] as const).map((outcome) => {
            const count = outcome === "review" ? head?.pending : head?.attention;
            const active = filter.outcome === outcome;
            return (
              <Button
                key={outcome}
                tone="ghost"
                data-queue={outcome}
                aria-pressed={active}
                onClick={() => onFilter({ ...filter, outcome: active ? "all" : outcome })}
              >
                <IconLabel name={outcome === "review" ? "ListTodo" : "AlertTriangle"}>
                  {outcomeLabels[outcome]}
                </IconLabel>
                <span className="trg-count">{count ?? "…"}</span>
              </Button>
            );
          })}
          {filtered && (
            <Button tone="ghost" onClick={() => onFilter({ projectId: filter.projectId, outcome: "all" })}>
              <IconLabel name="X">Clear filters</IconLabel>
            </Button>
          )}
        </div>
      </div>
      <div className="trg-feed-results" key={JSON.stringify([filter.projectId, filter.type, filter.outcome])}>
        {paused && (
          <p className="trg-feed-banner" data-tone="paused">
            <IconLabel name="Pause">Recording is paused. Reviews are read-only until you resume.</IconLabel>
            <Button tone="ghost" onClick={openSettings}>
              Open settings
            </Button>
          </p>
        )}
        <div role="status" className="trg-sr">
          {announcement}
        </div>
        <QueryStatus query={feed} loading="Loading activity…" fallback="Could not load activity." />
        {feed.isSuccess && !rows.length && (
          <p className="trg-empty">
            {emptyText[filter.outcome]}
            {filter.outcome === "all" && !filter.type && " Older evidence may have expired."}
          </p>
        )}
        {groupByDay(keyed).map(({ day, rows: group }) => {
          const label = dayLabel(day, today);
          const heading = `${base}-day-${day}`;
          return (
            <section key={day} className="trg-feed-day" aria-labelledby={heading}>
              <h3 aria-label={label}>
                <time id={heading} dateTime={localDate(day)}>
                  {label}
                </time>
                <span>Decision</span>
                <span>Delivery</span>
                <span>Recorded</span>
              </h3>
              <ul className="trg-activity">
                {group.map(({ key, trigger, item, plan, recordedAt }) => {
                  const open = expanded === key;
                  const title = triggerTitle(trigger);
                  return (
                    <ActivityRow
                      key={key}
                      trigger={trigger}
                      item={item}
                      plan={plan}
                      recordedAt={recordedAt}
                      compact={filter.outcome !== "review"}
                      paused={paused}
                      open={open}
                      onToggle={() => setExpanded(open ? null : key)}
                      announce={onResult}
                      context={
                        <div className="trg-feed-context">
                          <SourceIcon type={trigger.type} />
                          <button
                            type="button"
                            className="trg-feed-trigger"
                            title={`Open ${title}`}
                            onClick={() => openTrigger(trigger)}
                          >
                            {title}
                          </button>
                          <span className="trg-muted">
                            {filter.projectId === null && (
                              <>
                                <span className="trg-event-project">
                                  {names.get(trigger.projectId) ?? trigger.projectId}
                                </span>
                              </>
                            )}
                            {sourceOf(trigger.type).title}
                          </span>
                        </div>
                      }
                    />
                  );
                })}
              </ul>
            </section>
          );
        })}
        <LoadMore query={feed} />
      </div>
    </div>
  );
}
