import { plural } from "../shared/text";
import { useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { Button, Dialog } from "bb-plugins-ui";
import type { LibraryWorker } from "../../factory/contract";
import type { managementContract } from "../../management-contract";
import { queries, refreshProject, type Project } from "../data/queries";
import { Failure } from "../shared/failure";
import { ProjectSelect } from "../shared/project-select";
import { QueryStatus } from "../shared/query-status";
import { Configuration } from "./configuration";
import { useWorkers } from "./directory";
import "./workers.css";

export function PinWorker({
  worker,
  projectId: initial,
  projects,
  close,
}: {
  worker: LibraryWorker;
  projectId: string;
  projects: Project[];
  close: () => void;
}) {
  const [projectId, choose] = useState(initial);
  const query = useWorkers(projectId);
  const rpc = useRpc<typeof managementContract>();
  const { name, revision } = worker;
  const data = query.data;
  const current = data?.workers.find((w) => w.name === name);
  const pinned = data?.pins.find((p) => p.name === name)?.revision;
  const same = current && pinned === revision;
  const affected = data?.bindings.filter((b) => b.name === name && b.revision === current?.revision).length;
  const pin = useMutation(
    {
      mutationFn: async () => {
        if (!data) throw new Error("Project unavailable");
        return rpc.call("library.pin", {
          projectId,
          name,
          revision,
          expected: current?.revision ?? 0,
          linked: data.linked,
        });
      },
      onSuccess: () => {
        refreshProject(projectId);
        close();
      },
    },
    queries,
  );
  return (
    <Dialog title={worker.title + " — Library revision " + revision} onClose={close} busy={pin.isPending} showClose>
      <div className="trg-stack fd-form">
        <label>
          Project
          <ProjectSelect
            projects={projects}
            value={projectId}
            disabled={pin.isPending}
            onChange={(id) => {
              choose(id);
              pin.reset();
            }}
          />
        </label>
        {!projectId && <p className="trg-muted">Choose the project to add this worker to.</p>}
        <QueryStatus query={query} loading="Loading project…" fallback="Could not load project workers." />
        <Configuration worker={worker} />
        <pre>{worker.instructions}</pre>
        {data && !query.error && (
          <>
            {same ? (
              <p>This revision is already pinned in the project.</p>
            ) : (
              <>
                {!data.workers.length && <p>This will be the project’s primary worker.</p>}
                {current && (
                  <p role="alert">
                    This replaces {current.title} ({name}, project revision {current.revision}) including its
                    instructions and model. Its role and execution settings stay in this project.
                  </p>
                )}
                {!!affected && <p role="alert">{plural(affected, "trigger binding")} will need fresh approval.</p>}
                {data.linked && <p role="alert">Pinning writes this worker to .foundry in the linked repository.</p>}
              </>
            )}
            {pin.error && <Failure error={pin.error} fallback="Could not pin worker." />}
            <div className="trg-actions">
              <Button onClick={close} disabled={pin.isPending}>
                Cancel
              </Button>
              <Button tone="primary" disabled={pin.isPending || !!same} onClick={() => pin.mutate()}>
                {same ? "Already added" : current ? "Replace project worker" : "Add to project"}
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
