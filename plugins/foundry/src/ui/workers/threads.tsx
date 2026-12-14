import { RunDestination } from "./execution";
import { useBbNavigate, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { DetailRow, useThread } from "../bb";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Worker, LibraryWorker } from "../../factory/contract";
import type { managementContract } from "../../management-contract";
import { queries, projectKey } from "../data/queries";
import { panelPath } from "../data/routes";
import { Button } from "bb-plugins-ui";
import { Dialog } from "bb-plugins-ui";
import { IconLabel } from "../shared/icon";
import { permissionLabels } from "../shared/permissions";
import { QueryStatus } from "../shared/query-status";
import { Run } from "./run";
import { originLabels, useAvailableWorkers, useWorkers } from "./directory";
import "./workers.css";

const approvalKey = ["worker-approvals"] as const;
export function useApprovalBadge() {
  const rpc = useRpc<typeof managementContract>();
  const { data, error } = useQuery(
    { queryKey: approvalKey, queryFn: () => rpc.call("workers.approvals", {}) },
    queries,
  );
  useRealtime("changed", () => {
    void queries.invalidateQueries({ queryKey: approvalKey }, { cancelRefetch: false });
  });
  return data && !error
    ? {
        count: data,
        label: data === 1 ? "1 worker request awaiting approval" : data + " worker requests awaiting approval",
      }
    : null;
}

type ThreadRef = { projectId: string; threadId: string };
type Target = ThreadRef & { environmentId: string | null };
// The menu unmounts on selection. Only carry the clicked thread's identity to the overlay.
const selectionKey = ["worker-thread-action"] as const;
export function selectThread(target: Target | null) {
  queries.setQueryData(selectionKey, target);
}
function close() {
  selectThread(null);
}
export function ThreadOverlay() {
  const { data } = useQuery<Target | null>({ queryKey: selectionKey, enabled: false, initialData: null }, queries);
  return data ? <Chooser key={data.threadId} target={data} /> : null;
}
function Chooser({ target }: { target: Target }) {
  const { projectId, threadId, environmentId } = target;
  const nav = useBbNavigate();
  const workers = useWorkers(projectId);
  const [worker, select] = useState<Worker | LibraryWorker | null>(null);
  const available = useAvailableWorkers(workers.data);
  if (worker)
    return (
      <Run
        worker={worker}
        projectId={projectId}
        origin={{ kind: "conversation", threadId, environmentId }}
        close={close}
      />
    );
  return (
    <Dialog title="Run worker" onClose={close} showClose>
      <QueryStatus query={workers} loading="Loading workers…" fallback="Could not load workers." />
      {!workers.error && workers.data && (
        <div className="trg-stack fd-form">
          {!available.length && workers.data.workers.length === 0 && (
            <>
              <p>No workers in this project.</p>
              <Button
                onClick={() => {
                  close();
                  nav.toPluginPanel(panelPath, { subPath: "workers/" + projectId });
                }}
              >
                Create a worker
              </Button>
            </>
          )}
          {available.map((w) => (
            <Button key={w.name} onClick={() => select(w)}>
              {w.title}
            </Button>
          ))}
          {workers.data.workers.map((w) => (
            <Button key={w.name} onClick={() => select(w)}>
              {w.title}
            </Button>
          ))}
        </div>
      )}
    </Dialog>
  );
}

function useProvenance({ projectId, threadId }: ThreadRef) {
  const { thread } = useThread(threadId);
  const rpc = useRpc<typeof managementContract>();
  const enabled = thread?.originPluginId === "foundry" && thread.projectId === projectId;
  const query = useQuery(
    {
      queryKey: [...projectKey(projectId), "provenance", threadId],
      enabled,
      queryFn: () => rpc.call("workers.provenance", { projectId, threadId }),
      staleTime: 30000,
    },
    queries,
  );
  return enabled ? query.data : null;
}
export function useWorkerVisible(target: ThreadRef) {
  return !!useProvenance(target);
}
export function WorkerContext(target: ThreadRef) {
  const run = useProvenance(target);
  const nav = useBbNavigate();
  if (!run) return null;
  const { origin } = run;
  return (
    <span className="bbui trg-host-slot">
      <Button
        tone="ghost"
        onClick={() =>
          nav.toPluginPanel(panelPath, {
            subPath: origin.kind === "automation" ? run.projectId + "/" + origin.triggerId : "workers/" + run.projectId,
          })
        }
      >
        <IconLabel name="foundry/factory">{run.name}</IconLabel>
      </Button>
    </span>
  );
}
export function WorkerInfo(target: ThreadRef) {
  const run = useProvenance(target);
  const nav = useBbNavigate();
  if (!run) return null;
  const { origin } = run;
  return (
    <div className="bbui trg-host-slot">
      <DetailRow label="Worker">{run.name}</DetailRow>
      <DetailRow label="Revision">
        {run.library && "Library "}
        {run.revision}
      </DetailRow>
      <RunDestination run={run} />
      <DetailRow label="Requested permissions">{permissionLabels[run.permissionMode]}</DetailRow>
      <DetailRow label="Started from">
        {origin.kind === "conversation" ? (
          <Button tone="ghost" onClick={() => nav.toThread(origin.threadId)}>
            {originLabels[origin.kind]}
          </Button>
        ) : origin.kind === "automation" ? (
          <Button
            tone="ghost"
            onClick={() => nav.toPluginPanel(panelPath, { subPath: run.projectId + "/" + origin.triggerId })}
          >
            {originLabels[origin.kind]}
          </Button>
        ) : (
          originLabels[origin.kind]
        )}
      </DetailRow>
    </div>
  );
}
