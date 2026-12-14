import { Workers } from "../workers/workers";
import { useRpc, type PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import { useLayoutEffect, useRef, useState } from "react";
import type { TemplatePin } from "../../core/catalog";
import type { Trigger } from "../../core/model";
import type { managementContract } from "../../management-contract";
import { sourceOf, type EventType } from "../../core/sources";
import { triggerStatus } from "../../core/views";
import type { z } from "zod";
import { DraftChanges, useDraftNavigation } from "./draft-navigation";
import { CatalogBrowser } from "../catalog/browser";
import { conditionText, SourceIcon, SourceFilter } from "./source";
import { Button } from "bb-plugins-ui";
import { Failure } from "../shared/failure";
import { DisclosureChevron, IconLabel } from "../shared/icon";
import { Time } from "../shared/time";
import { ProjectSelect } from "../shared/project-select";
import { AgentForm } from "./form/agent-form";
import { TriggerForm } from "./form/trigger-form";
import { useOpenSettings } from "../shared/settings-handoff";
import { plural } from "../shared/text";
import { TriggerDetail } from "./detail";
import { StatusBadge } from "../shared/status-badge";
import { stateOf, triggerStates, triggerTitle } from "./trigger-state";
import { pageSize, projectKey, useStatus, useRealtimeRefresh } from "../data/queries";
import { LoadMore, useCursorList } from "../shared/cursor-list";
import { useSettled } from "../shared/settled";
import { QueryStatus } from "../shared/query-status";
import { Feed } from "../activity/feed";
import { ReviewTab } from "../activity/review-tab";
import { activityPath, usePanelRoute } from "../data/routes";
import type { TaskSummary } from "../../core/views";
// Only the panel imports this sheet, after the features it renders, so panel rules win ties with theirs.
import "./triggers.css";
import "./list.css";

function useTriggerList(
  filter: string | null,
  search: string,
  status: z.infer<typeof triggerStatus>,
  enabled = true,
  type?: EventType,
) {
  const rpc = useRpc<typeof managementContract>();
  return useCursorList({
    enabled,
    // The rows stay in place while a changed search or filter loads.
    keepPrevious: true,
    queryKey: [...projectKey(filter), "list", search.trim().toLowerCase(), status, type],
    fetch: (cursor) =>
      rpc.call("manage.list", {
        projectId: filter,
        search: search.trim(),
        status,
        ...(type ? { type } : {}),
        limit: pageSize,
        ...cursor,
      }),
  });
}

export function PanelHeader(props: PluginNavPanelProps) {
  const { route, projects, open, newPath, filter } = usePanelRoute(props);
  // Observe the panel's cached first page without making a second request.
  const firstPage = useTriggerList(filter, "", "all", false).query.data?.pages[0];
  const showNew = route?.kind === "detail" || (route?.kind === "list" && !firstPage?.projectEmpty);
  const openSettings = useOpenSettings();
  if (route?.kind === "integrations" && route.provider) return null;
  return (
    <div className="bbui trg-header">
      {showNew && (
        <Button
          tone="primary"
          disabled={!projects.data?.length}
          onClick={() => open(newPath)}
          title="New trigger"
          aria-label="New trigger"
        >
          <IconLabel name="Plus">
            <span className="trg-header-new-label">New trigger</span>
          </IconLabel>
        </Button>
      )}
      <Button tone="ghost" title="Foundry settings" aria-label="Foundry settings" onClick={openSettings}>
        <IconLabel name="Settings">
          <span className="trg-header-settings-label">Settings</span>
        </IconLabel>
      </Button>
    </div>
  );
}

export function Panel(props: PluginNavPanelProps) {
  const guard = useDraftNavigation(props.subPath);
  const state = usePanelRoute({ subPath: guard.path }, guard.intercept);
  const { project, projects, route, entry, open, openDetail, filter, catalogPath } = state;
  const [announcement, notify] = useState("");
  const [runs, setRuns] = useState(false);
  const feeding = route?.kind === "feed";
  const feedFilter = feeding ? { projectId: route.projectId, outcome: route.outcome, type: route.type } : undefined;
  const browsing = route?.kind === "catalog" || route?.kind === "integrations";
  const pin = route?.kind === "catalog" ? route.pin : null;
  const catalogRef = useRef<HTMLDivElement>(null);
  const previousPin = useRef(pin?.id);
  useLayoutEffect(() => {
    if (browsing && !pin && previousPin.current) {
      const target = catalogRef.current?.querySelector<HTMLButtonElement>(`[data-entry="${previousPin.current}"]`);
      target?.focus();
    }
    previousPin.current = pin?.id;
  }, [browsing, pin?.id]);
  const review = ({ id, version }: TemplatePin) => open(catalogPath + "/" + id + "/" + version);
  const backToCatalog = () => open(catalogPath);
  const save = (trigger: Trigger) => {
    notify(`Saved ${triggerTitle(trigger)} as a disabled draft at revision ${trigger.revision}.`);
    openDetail(trigger.projectId, trigger.id + "/activity", true);
  };
  useRealtimeRefresh();
  let content;
  if (browsing && !pin) {
    content = null;
  } else if (browsing && !entry) {
    content = (
      <div className="trg-empty trg-stack">
        <p>This version is unavailable. Review the current catalog before continuing.</p>
        <Button onClick={backToCatalog}>Back to Catalog</Button>
      </div>
    );
  } else if (!projects.data) {
    content = (
      <div className="trg-empty">
        <QueryStatus query={projects} loading="Loading projects…" fallback="Could not load BB projects." />
      </div>
    );
  } else if (!projects.data.length && route?.kind !== "workers") {
    content = <p className="trg-empty">Create a BB project to start recording events.</p>;
  } else if (!route || (route.projectId && !project)) {
    content = (
      <div className="trg-empty trg-stack">
        <p>That project or link is unavailable.</p>
        <Button onClick={() => open("")}>View all projects</Button>
      </div>
    );
  } else if (route.kind === "workers" || (feeding && runs)) {
    // No project is chosen for the user: worker runs and a library run ask for one.
    const current = state.defaultProject?.id ?? "";
    const template = route.kind === "workers" ? route.template : undefined;
    content = (
      <Workers
        key={current + template}
        projects={projects.data}
        projectId={current}
        history={feeding}
        template={template}
        closeTemplate={() => open("", true)}
        onProject={(id) => open(feeding ? id + "/activity" : "workers/" + id)}
      />
    );
  } else if (feeding && feedFilter) {
    content = (
      <Feed
        projects={projects.data}
        filter={feedFilter}
        onFilter={(next) => open(activityPath(next))}
        openTrigger={(trigger) => openDetail(trigger.projectId, trigger.id + "/activity")}
      />
    );
  } else if (entry) {
    const form = {
      projects: projects.data,
      initialProject: state.defaultProject?.id ?? "",
      onSave: save,
      onCancel: backToCatalog,
    };
    content = (
      <div className="trg-review" key={JSON.stringify([guard.path, form.initialProject])}>
        <div className="trg-page">
          <Button className="trg-back" tone="ghost" onClick={backToCatalog}>
            <IconLabel name="ArrowLeft">Back to Catalog</IconLabel>
          </Button>
          <TriggerForm {...form} template={entry} />
        </div>
      </div>
    );
  } else if (!browsing && !feeding) {
    content = (
      <TriggerPanel
        key={filter ?? ""}
        state={state}
        projects={projects.data}
        route={route}
        notify={notify}
        save={save}
      />
    );
  }
  return (
    <div className="bbui trg-panel">
      <nav className="trg-tabs trg-main-tabs" aria-label="Foundry">
        <button
          type="button"
          aria-current={route?.kind === "workers" ? "page" : undefined}
          onClick={() => open(filter ? "workers/" + filter : "")}
        >
          Workers
        </button>
        <button
          type="button"
          aria-current={!browsing && !feeding && route?.kind !== "workers" ? "page" : undefined}
          onClick={() => {
            if (route?.kind !== "list") open(filter ?? "automations");
          }}
        >
          Automations
        </button>
        <button
          type="button"
          aria-current={browsing ? "page" : undefined}
          onClick={() => {
            if (!browsing || pin) backToCatalog();
          }}
        >
          Catalog
        </button>
        <ReviewTab
          key={filter ?? ""}
          projectId={filter}
          feedFilter={feedFilter}
          onOpen={() => {
            if (!feeding) open(activityPath({ projectId: filter, outcome: "all" }));
          }}
          onReview={() => open(activityPath({ projectId: filter, outcome: "review" }))}
        />
      </nav>
      {feeding && (
        <div className="trg-actions">
          <Button aria-pressed={!runs} onClick={() => setRuns(false)}>
            Event history
          </Button>
          <Button aria-pressed={runs} onClick={() => setRuns(true)}>
            Worker runs
          </Button>
        </div>
      )}
      <div role="status" className="trg-sr">
        {announcement}
      </div>
      {projects.isRefetchError && (
        <Failure
          error={projects.error}
          fallback="Could not refresh BB projects. Showing the last available list."
          retry={() => {
            void projects.refetch();
          }}
        />
      )}
      <DraftChanges.Provider value={guard}>
        {browsing && (
          <div className="trg-browser" ref={catalogRef} hidden={Boolean(pin)}>
            <CatalogBrowser state={state} onUse={review} />
          </div>
        )}
        {content}
      </DraftChanges.Provider>
      {guard.dialog}
    </div>
  );
}

type PanelState = ReturnType<typeof usePanelRoute>;
type Project = NonNullable<PanelState["project"]>;
type Route = NonNullable<PanelState["route"]>;

function TriggerPanel({
  state,
  projects,
  route,
  notify,
  save,
}: {
  state: PanelState;
  projects: Project[];
  route: Exclude<Route, { kind: "catalog" | "integrations" | "feed" | "workers" }>;
  notify: (message: string) => void;
  save: (trigger: Trigger) => void;
}) {
  const { open, openDetail, newPath, navigate, filter, project, defaultProject } = state;
  const openSettings = useOpenSettings();
  const names = new Map(projects.map(({ id, name }) => [id, name]));
  const back = () => open(filter ?? "automations");
  const creation = { projects, initialProject: defaultProject?.id ?? "", onCancel: back };
  const compose = (projectId: string) =>
    navigate.toCompose({
      projectId,
      focusPrompt: true,
      initialPrompt: `Use the Foundry skill to help me create a disabled trigger in project ${projectId}. Ask what to watch, which task to create, and whether to leave it unassigned or run it with a specific Tasks preset. Save a disabled draft only. Leave activation for separate approval.`,
    });
  const picker = (
    <ProjectSelect
      filter
      label="Filter by project"
      projects={projects}
      value={filter ?? ""}
      onChange={(id) => open(id || "automations")}
    />
  );
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const [status, setStatus] = useState<z.infer<typeof triggerStatus>>("all");
  const [source, setSource] = useState<EventType>();
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const listRef = useRef<HTMLDivElement>(null);
  const queryRef = useRef<HTMLInputElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const lastRow = useRef("");
  const listScroll = useRef(0);
  const hasDetail = route.kind !== "list";
  const focusSearch = route.kind === "list" && route.focusSearch;
  const previousDetail = useRef(hasDetail);
  const term = useSettled(search.trim());
  const { query: list, items } = useTriggerList(filter, term, archived ? "archived" : status, !hasDetail, source);
  const head = list.data?.pages[0];
  const paused = useStatus(hasDetail);
  useLayoutEffect(() => {
    if (hasDetail && !previousDetail.current) backRef.current?.focus();
    if (!hasDetail && previousDetail.current) {
      const scroll = listRef.current;
      const active = scroll?.querySelector<HTMLButtonElement>(`[data-trigger="${CSS.escape(lastRow.current)}"]`);
      if (scroll) scroll.scrollTop = listScroll.current;
      (active ?? queryRef.current)?.focus({ preventScroll: true });
    }
    if (focusSearch) {
      queryRef.current?.focus();
      queryRef.current?.select();
    }
    previousDetail.current = hasDetail;
  }, [hasDetail, focusSearch]);
  const filtered = Boolean(search.trim() || source || (!archived && status !== "all"));
  function clearFilters() {
    setSearch("");
    setSource(undefined);
    setStatus("all");
    queryRef.current?.focus();
  }
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    const group = groups.get(item.projectId);
    if (group) group.push(item);
    else groups.set(item.projectId, [item]);
  }
  return (
    <>
      {(hasDetail ? paused.data?.paused : head?.paused) && (
        <div className="trg-pause-banner">
          <span>
            <IconLabel name="Pause">Recording is paused across all projects.</IconLabel>
          </span>
          <Button tone="ghost" onClick={openSettings}>
            Open settings
          </Button>
        </div>
      )}
      {hasDetail ? (
        <section className="trg-detail" aria-label="Trigger detail" key={route.kind}>
          <div className="trg-page">
            <Button tone="ghost" className="trg-back" ref={backRef} onClick={back}>
              <IconLabel name="ArrowLeft">Back to Automations</IconLabel>
            </Button>
            {route.kind === "agent" && <AgentForm {...creation} onCompose={compose} />}
            {route.kind === "new" && <TriggerForm {...creation} onSave={save} />}
            {route.kind === "detail" && project && (
              <TriggerDetail
                key={route.triggerId}
                projects={projects}
                project={project}
                route={route}
                open={(suffix) => (suffix ? openDetail(project.id, suffix) : back())}
                onSave={save}
                notify={notify}
              />
            )}
          </div>
        </section>
      ) : head?.projectEmpty ? (
        <div className="trg-start">
          {filter && <div className="trg-filter">{picker}</div>}
          <div className="trg-empty trg-onboarding">
            <IconLabel name="foundry/webhook">
              <h2>Connect events to your work</h2>
            </IconLabel>
            <p>
              Turn GitHub issues, Sentry alerts and recurring schedules into BB tasks. Leave them unassigned or run them
              with an agent.
            </p>
            <div className="trg-actions">
              <Button tone="primary" onClick={() => open(newPath)}>
                <IconLabel name="Plus">New trigger</IconLabel>
              </Button>
              <Button onClick={() => open(state.catalogPath)}>Browse catalog</Button>
              <Button tone="ghost" onClick={() => (filter ? compose(filter) : open("agent"))}>
                Create with agent
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <section className="trg-list" aria-label="Trigger list">
          <div className="trg-list-toolbar" role="group" aria-label="Filter triggers">
            <input
              ref={queryRef}
              type="search"
              aria-label="Search triggers"
              value={search}
              placeholder="Search triggers…"
              maxLength={64}
              onChange={(event) => setSearch(event.target.value)}
            />
            {picker}
            {!archived && (
              <select
                aria-label="Trigger status"
                value={status}
                onChange={(event) => setStatus(triggerStatus.parse(event.target.value))}
              >
                <option value="all">All statuses</option>
                <option value="enabled">Enabled</option>
                <option value="disabled">Disabled</option>
              </select>
            )}
            <SourceFilter value={source} onChange={setSource} />
          </div>
          <div
            className="trg-list-scroll"
            aria-busy={list.isPlaceholderData || undefined}
            ref={listRef}
            onScroll={(event) => {
              listScroll.current = event.currentTarget.scrollTop;
            }}
          >
            {archived && <h2 className="trg-archive-label">Archived triggers</h2>}
            <QueryStatus
              query={list}
              className="trg-empty"
              loading="Loading triggers…"
              fallback="Could not load triggers."
            />
            {head && !items.length && (
              <div className="trg-empty trg-actions">
                <p>{archived && !filtered ? "No archived triggers." : "No triggers match these filters."}</p>
                {filtered && <Button onClick={clearFilters}>Clear filters</Button>}
              </div>
            )}
            {items.length > 0 && (
              <div className="trg-columns trg-list-labels" aria-hidden="true">
                <span>Trigger</span>
                <span>Source</span>
                <span>Last fired</span>
                <span>Status</span>
              </div>
            )}
            {[...groups].map(([id, rows]) => {
              const closed = !filter && collapsed.has(id);
              return (
                <div key={id}>
                  {!filter && (
                    <h3 className="trg-group">
                      <button
                        type="button"
                        aria-expanded={!closed}
                        onClick={() => {
                          const next = new Set(collapsed);
                          if (closed) next.delete(id);
                          else next.add(id);
                          setCollapsed(next);
                        }}
                      >
                        <DisclosureChevron />
                        {names.get(id) ?? "Unavailable project"}
                      </button>
                    </h3>
                  )}
                  {!closed && (
                    <ul className="trg-trigger-list">
                      {rows.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            className="trg-trigger-row trg-columns"
                            data-trigger={item.id}
                            aria-current={item.id === lastRow.current ? "true" : undefined}
                            onClick={() => {
                              lastRow.current = item.id;
                              listScroll.current = listRef.current?.scrollTop ?? 0;
                              openDetail(item.projectId, item.id + "/activity");
                            }}
                          >
                            <span className="trg-row-title">
                              <strong>{triggerTitle(item)}</strong>
                              <span className="trg-muted">{rowOutcome(item)}</span>
                            </span>
                            <span className="trg-source-title" title={conditionText(item)}>
                              <SourceIcon type={item.type} />
                              {sourceOf(item.type).title}
                            </span>
                            <span className="trg-row-time">
                              {item.lastFiredAt ? (
                                <>
                                  <span className="trg-sr">Last fired </span>
                                  <Time value={item.lastFiredAt} />
                                </>
                              ) : (
                                "Never"
                              )}
                            </span>
                            <StatusBadge {...triggerStates[stateOf(item, head?.paused === true)]} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
            <LoadMore query={list} className="trg-list-more" label="Load more triggers" />
          </div>
          <div className="trg-list-footer">
            <Button tone="ghost" onClick={() => setArchived(!archived)}>
              <IconLabel name={archived ? "ArrowLeft" : "Archive"}>
                {archived ? "Back to current triggers" : "View archived triggers"}
              </IconLabel>
            </Button>
            {filtered && items.length > 0 && (
              <Button tone="ghost" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </div>
        </section>
      )}
    </>
  );
}

/** What a match does, in a few words for the list. */
function rowOutcome({
  taskMode,
  runsAgent,
  activeSubscriptions,
}: TaskSummary & {
  activeSubscriptions: number;
}) {
  if (runsAgent) return "Creates a task and runs an agent";
  if (taskMode === "automatic") return "Creates a task";
  if (taskMode === "review") return "Proposes a task";
  if (activeSubscriptions) return `Shares with ${plural(activeSubscriptions, "plugin")}`;
  return "Records history";
}
