import { useState } from "react";
import { templates, portable, type LibraryWorker, type Worker, type Overview } from "../../factory/contract";
import { queries, projectKey, type Project } from "../data/queries";
import { Button } from "bb-plugins-ui";
import { ProjectSelect } from "../shared/project-select";
import { QueryStatus } from "../shared/query-status";
import { IconLabel } from "../shared/icon";
import { Run } from "./run";
import { History } from "./history";
import { Editor } from "./editor";
import { WorkerActivity, type Selection } from "./activity";
import { WorkerCard } from "./worker-card";
import { useQuery } from "@tanstack/react-query";
import { useRpc, useBbNavigate } from "@get-bb/plugin-sdk/app";
import type { managementContract } from "../../management-contract";
import { Disclosure } from "../shared/disclosure";
import { WorkerIcon } from "./appearance";
import { PinWorker } from "./pin";
import { useLibrary, useWorkers } from "./directory";
import "./workers.css";
export function Workers({
  projects,
  projectId,
  onProject,
  template,
  closeTemplate,
  history = false,
}: {
  projects: Project[];
  projectId: string;
  onProject: (id: string) => void;
  template?: string | undefined;
  closeTemplate: () => void;
  history?: boolean;
}) {
  const [pages, setPages] = useState<number[]>([]);
  const query = useWorkers(history ? projectId : "", pages.at(-1));
  const rpc = useRpc<typeof managementContract>();
  const nav = useBbNavigate();
  const library = useLibrary(!history);
  const overview = useQuery(
    {
      queryKey: [...projectKey(null), "worker-overview"],
      enabled: !history,
      queryFn: () => rpc.call("workers.overview", {}),
    },
    queries,
  );
  const [editing, edit] = useState<{ worker: Worker; scope?: Overview } | null>(null);
  const [revisions, showRevisions] = useState<{ name: string; projectId: string | null } | null>(null);
  const [pin, select] = useState<LibraryWorker | null>(null);
  const [run, start] = useState<
    (Omit<Selection, "worker"> & { worker: Worker | LibraryWorker; projectId?: string }) | null
  >(null);
  const [search, find] = useState("");
  const preset = templates.find((t) => t.name === template);
  function create(t?: typeof preset): Worker {
    return {
      ...(t ?? { name: "", title: "", instructions: "" }),
      revision: 0,
      role: "custom",
      harness: { type: "", model: "", reasoningLevel: null },
    };
  }
  const selected = editing ?? (preset ? { worker: create(preset) } : null);
  const term = search.trim().toLowerCase();
  function matches(w: LibraryWorker) {
    return [w.title, w.name, w.description].some((text) => text?.toLowerCase().includes(term));
  }
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const scopes = overview.data?.projects ?? [];
  const workers = library.data ?? [];
  type Local = { scope: Overview; worker: Worker };
  const usageByName = new Map<string, Map<string, (Local & { revision: number }) | null>>();
  function projectUsage(name: string) {
    let usage = usageByName.get(name);
    if (!usage) {
      usage = new Map();
      usageByName.set(name, usage);
    }
    return usage;
  }
  for (const r of overview.data?.recent ?? []) projectUsage(r.name).set(r.projectId, null);
  const locals: Local[] = [];
  for (const scope of scopes) {
    const pins = new Map(scope.pins.map((p) => [p.name, p.revision]));
    for (const worker of scope.workers) {
      const revision = pins.get(worker.name);
      if (revision) projectUsage(worker.name).set(scope.projectId, { scope, worker, revision });
      else locals.push({ scope, worker });
    }
  }
  const empty = !workers.length && !locals.length;
  const shared = workers.filter(matches);
  const local = locals.filter(({ worker }) => matches(worker));
  function actions(worker: Worker, scope?: Overview) {
    return {
      history: () => showRevisions({ name: worker.name, projectId: scope?.projectId ?? null }),
      edit: () => edit(scope ? { worker, scope } : { worker }),
    };
  }
  function usage(w: LibraryWorker) {
    const used = projectUsage(w.name);
    if (!used.size) return <span className="trg-muted">No project usage yet</span>;
    return (
      <Disclosure label={used.size === 1 ? "1 project" : used.size + " projects"}>
        {[...used].map(([id, entry]) => (
          <div key={id} className="fd-usage">
            <strong>{projectNames.get(id) ?? id}</strong>
            {entry ? (
              <>
                <p className="trg-muted">Library revision {entry.revision}</p>
                <div className="trg-actions">
                  <Button tone="ghost" onClick={actions(entry.worker, entry.scope).edit}>
                    Project settings
                  </Button>
                  <Button tone="ghost" onClick={actions(entry.worker, entry.scope).history}>
                    History
                  </Button>
                  <Button onClick={() => start({ worker: entry.worker, projectId: id, origin: { kind: "manual" } })}>
                    Run project revision
                  </Button>
                  {entry.scope.bindings
                    .filter((b) => b.name === w.name)
                    .map((b) => (
                      <Button
                        key={b.triggerId}
                        onClick={() => nav.toPluginPanel("manage", { subPath: id + "/" + b.triggerId })}
                      >
                        {b.revision === entry.worker.revision ? "Trigger" : "Review changes"} {b.triggerId}
                      </Button>
                    ))}
                </div>
              </>
            ) : (
              <p className="trg-muted">Recent run</p>
            )}
          </div>
        ))}
      </Disclosure>
    );
  }
  const newWorker = (
    <Button tone="primary" onClick={() => edit({ worker: create() })}>
      <IconLabel name="Plus">New worker</IconLabel>
    </Button>
  );
  return (
    <div className="trg-review">
      <div className="trg-page trg-stack fd-form">
        {selected ? (
          <Editor
            initial={selected.worker}
            library={workers}
            linked={!!selected.scope?.linked}
            count={selected.scope?.bindings.filter((b) => b.name === selected.worker.name).length ?? 0}
            projectId={selected.scope?.projectId ?? null}
            close={() => {
              edit(null);
              if (template) closeTemplate();
            }}
          />
        ) : history ? (
          <>
            <div className="trg-actions">
              <ProjectSelect
                label="Filter by project"
                projects={projects}
                value={projectId}
                onChange={(id) => {
                  setPages([]);
                  onProject(id);
                }}
              />
            </div>
            {!projectId && <p className="trg-muted">Choose a project to see its worker runs.</p>}
            {query.data ? (
              <WorkerActivity data={query.data} start={start} pages={pages} setPages={setPages} />
            ) : (
              <QueryStatus query={query} fallback="Could not load worker runs." />
            )}
          </>
        ) : (
          <>
            <QueryStatus query={library} fallback="Could not load workers." />
            <QueryStatus query={overview} fallback="Could not load project usage." />
            {(!empty || term) && (
              <div className="trg-actions">
                <input
                  type="search"
                  aria-label="Search workers"
                  placeholder="Search workers…"
                  value={search}
                  onChange={(e) => find(e.target.value)}
                />
                {newWorker}
              </div>
            )}
            {empty && !term && library.data && overview.data && (
              <div className="trg-stack fd-form fd-start">
                <h2>Create your first worker</h2>
                <p className="trg-muted">
                  Start with a template or write your own instructions. Choose a project when you run it.
                </p>
                <div className="trg-actions">
                  {templates.map((t) => (
                    <Button key={t.name} onClick={() => edit({ worker: create(t) })}>
                      <WorkerIcon {...t} />
                      {t.title}
                    </Button>
                  ))}
                </div>
                {newWorker}
              </div>
            )}
            {!projects.length && !empty && <p>Create a BB project to run a worker.</p>}
            {(!!shared.length || !!local.length) && (
              <div className="fd-workers">
                {shared.map((w) => (
                  <WorkerCard
                    key={w.name}
                    worker={w}
                    {...actions({ ...w, role: "custom" })}
                    disabled={!projects.length}
                    run={() => start({ worker: w, origin: { kind: "manual" } })}
                  >
                    {usage(w)}
                  </WorkerCard>
                ))}
                {local.map(({ scope, worker: w }) => (
                  <WorkerCard
                    key={scope.projectId + ":" + w.name}
                    worker={w}
                    project={projectNames.get(scope.projectId) ?? scope.projectId}
                    {...actions(w, scope)}
                    links={scope.bindings.filter((b) => b.name === w.name)}
                    latest={scope.latest.find((r) => r.name === w.name)}
                    copy={() => edit({ worker: { ...portable(w), role: "custom", revision: 0 } })}
                    run={() => start({ worker: w, projectId: scope.projectId, origin: { kind: "manual" } })}
                  />
                ))}
              </div>
            )}
            {term && !shared.length && !local.length && (
              <div className="trg-actions">
                <p role="status">No workers match your search.</p>
                <Button onClick={() => find("")}>Clear search</Button>
              </div>
            )}
            {pin && <PinWorker worker={pin} projects={projects} projectId={projectId} close={() => select(null)} />}
          </>
        )}
        {revisions && (
          <History
            {...revisions}
            {...(!revisions.projectId &&
              !!projects.length && {
                pin: (worker: LibraryWorker) => {
                  showRevisions(null);
                  select(worker);
                },
              })}
            close={() => showRevisions(null)}
          />
        )}
        {run && (
          <Run
            projectId={projectId}
            {...run}
            projects={"role" in run.worker ? undefined : projects}
            projectName={"role" in run.worker ? projectNames.get(run.projectId ?? projectId) : undefined}
            close={() => start(null)}
          />
        )}
      </div>
    </div>
  );
}
