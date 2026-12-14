import { plural } from "../shared/text";
import { useWorkers } from "./directory";
import { useProjects } from "../data/queries";
import { ProjectSelect } from "../shared/project-select";
import { QueryStatus } from "../shared/query-status";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useBbContext, useRpc } from "@get-bb/plugin-sdk/app";
import { Button, Dialog } from "bb-plugins-ui";
import type { managementContract } from "../../management-contract";
import type { Directory, Worker } from "../../factory/contract";
import { queries, refreshProject } from "../data/queries";
import { Failure } from "../shared/failure";
import { IconLabel } from "../shared/icon";
import { FactoryFiles } from "./factory-files";
import { Repository } from "./repository";
import "./workers.css";

function reference({ name, revision }: Worker) {
  return { name, revision };
}

export function FactoryControl() {
  const [open, show] = useState(false);
  const [selected, choose] = useState("");
  const projects = useProjects(true);
  const context = useBbContext();
  // The open project when there is one. Otherwise the user chooses; the first project is never assumed.
  const projectId = projects.data?.find(({ id }) => id === (selected || context.projectId))?.id ?? "";
  const query = useWorkers(open ? projectId : "");
  return (
    <div className="trg-actions">
      <QueryStatus query={projects} fallback="Could not load projects." />
      {projects.data && (
        <ProjectSelect projects={projects.data} label="Factory project" value={projectId} onChange={choose} />
      )}
      <Button disabled={!projectId} onClick={() => show(true)}>
        Factory settings
      </Button>
      {open &&
        (query.data ? (
          <FactorySettings projectId={projectId} data={query.data} close={() => show(false)} />
        ) : (
          <QueryStatus query={query} loading="Loading factory…" fallback="Could not load factory." />
        ))}
    </div>
  );
}
function FactorySettings({ projectId, data, close }: { projectId: string; data: Directory; close: () => void }) {
  const rpc = useRpc<typeof managementContract>();
  const [view, show] = useState<"settings" | "repository" | "export">("settings");
  const { workers, linked, bindings } = data;
  const current = workers.find((w) => w.role === "foreman");
  const [name, select] = useState(current?.name);
  const next = workers.find((w) => w.name === name);
  const changed = next && current && next !== current;
  const affected = bindings.filter((b) => [current, next].some((w) => w?.name === b.name && w.revision === b.revision));
  const save = useMutation(
    {
      mutationFn: (choice: { current: Worker; next: Worker }) =>
        rpc.call("factory.primary", {
          projectId,
          linked,
          current: reference(choice.current),
          next: reference(choice.next),
        }),
      onSuccess: () => {
        refreshProject(projectId);
        close();
      },
    },
    queries,
  );
  const tree = useMutation({ mutationFn: () => rpc.call("factory.export", { projectId }) }, queries);
  const repository = linked ? "Review repository changes" : "Link repository";
  if (view === "repository")
    return (
      <Dialog showClose title={repository} onClose={close}>
        <Repository projectId={projectId} close={close} />
      </Dialog>
    );
  if (view === "export")
    return (
      <Dialog showClose className="fd-files-dialog" title="Open Factory Spec 0.1" onClose={close}>
        {tree.isPending && <p role="status">Preparing files…</p>}
        {tree.error && <Failure error={tree.error} fallback="Could not export." />}
        {tree.data && <FactoryFiles files={tree.data} />}
      </Dialog>
    );
  return (
    <Dialog showClose busy={save.isPending} title="Factory settings" onClose={close}>
      <div className="trg-stack fd-form">
        {current && (
          <>
            <label>
              Primary worker
              <select
                value={name}
                disabled={workers.length < 2 || save.isPending}
                onChange={(e) => select(e.target.value)}
              >
                {workers.map((w) => (
                  <option key={w.name} value={w.name}>
                    {w.title} ({w.name})
                  </option>
                ))}
              </select>
            </label>
            <p className="trg-muted">
              Imported automations without a target use this worker. Its provider and model set the defaults for factory
              exports.
            </p>
            {workers.length < 2 && <p>Add another worker to change the primary.</p>}
            {changed && (
              <>
                <p>
                  Changing the primary creates new revisions for both workers. Existing triggers keep their assigned
                  workers.
                </p>
                {affected.length > 0 && (
                  <p role="alert">Saving suspends {plural(affected.length, "trigger binding")} until reviewed.</p>
                )}
                {linked && (
                  <p role="alert">This rewrites both worker files in .foundry. Comments and formatting may change.</p>
                )}
                {save.error && (
                  <Failure
                    error={save.error}
                    fallback="Could not change the primary worker. Check the factory files and reopen settings."
                  />
                )}
                <div className="trg-actions">
                  <Button onClick={close} disabled={save.isPending}>
                    Cancel
                  </Button>
                  <Button tone="primary" disabled={save.isPending} onClick={() => save.mutate({ current, next })}>
                    {save.isPending ? "Saving…" : "Change primary worker"}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        {!changed && (
          <div className="trg-actions">
            <Button onClick={() => show("repository")}>
              <IconLabel name="GitBranch">{repository}</IconLabel>
            </Button>
            {!!workers.length && (
              <Button
                onClick={() => {
                  show("export");
                  tree.mutate();
                }}
              >
                <IconLabel name="FileCode">View factory files</IconLabel>
              </Button>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
