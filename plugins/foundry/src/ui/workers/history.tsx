import { useState } from "react";
import { Configuration } from "./configuration";
import { useQuery } from "@tanstack/react-query";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { managementContract } from "../../management-contract";
import { queries, projectKey } from "../data/queries";
import type { LibraryWorker } from "../../factory/contract";
import { Dialog, Button } from "bb-plugins-ui";
import { QueryStatus } from "../shared/query-status";
import "./workers.css";
export function History({
  projectId,
  name,
  close,
  pin,
}: {
  pin?: (worker: LibraryWorker) => void;
  projectId: string | null;
  name: string;
  close: () => void;
}) {
  const [revision, select] = useState<number>();
  const rpc = useRpc<typeof managementContract>();
  const query = useQuery(
    {
      queryKey: [...projectKey(projectId), "history", name],
      queryFn: async () =>
        projectId ? rpc.call("workers.history", { projectId, name }) : rpc.call("library.history", { name }),
    },
    queries,
  );
  const worker = query.data?.find((w) => w.revision === revision) ?? query.data?.[0];
  return (
    <Dialog showClose title="Worker history" onClose={close}>
      <div className="trg-stack fd-form">
        {worker ? (
          <>
            <label>
              Revision
              <select value={worker.revision} onChange={(e) => select(Number(e.target.value))}>
                {query.data?.map((w) => (
                  <option key={w.revision} value={w.revision}>
                    Revision {w.revision}
                  </option>
                ))}
              </select>
            </label>
            <strong>{worker.title}</strong>
            <Configuration worker={worker} />
            <pre>{worker.instructions}</pre>
            {pin && <Button onClick={() => pin(worker)}>Pin this revision</Button>}
          </>
        ) : (
          <QueryStatus query={query} fallback="History unavailable" />
        )}
      </div>
    </Dialog>
  );
}
