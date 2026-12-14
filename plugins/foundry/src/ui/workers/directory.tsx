import type { managementContract } from "../../management-contract";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { useQuery } from "@tanstack/react-query";
import { type Directory, type Definition, type Invocation } from "../../factory/contract";
import { queries, projectKey } from "../data/queries";
import { ProviderName } from "../triggers/provider-select";
import "./workers.css";

export const originLabels: Record<Invocation["origin"]["kind"], string> = {
  manual: "Manual run",
  conversation: "Parent thread",
  automation: "Trigger",
};

export function ModelName({ harness }: { harness: Definition["harness"] }) {
  return (
    <div className="fd-model">
      <ProviderName id={harness.type} />
      <p className="trg-muted">{harness.model}</p>
    </div>
  );
}

export function useLibrary(enabled = true) {
  const rpc = useRpc<typeof managementContract>();
  return useQuery(
    { queryKey: [...projectKey(null), "library"], enabled, queryFn: () => rpc.call("library.list", {}) },
    queries,
  );
}
export function useAvailableWorkers(data: Directory | undefined, enabled = true) {
  const library = useLibrary(enabled);
  const names = new Set(data?.workers.map((w) => w.name));
  return library.data?.filter((w) => !names.has(w.name)) ?? [];
}
export function useWorkers(projectId: string, before?: number) {
  const rpc = useRpc<typeof managementContract>();
  return useQuery(
    {
      queryKey: [...projectKey(projectId), "workers", before],
      enabled: Boolean(projectId),
      queryFn: () => rpc.call("workers.list", { projectId, ...(before !== undefined && { before }) }),
    },
    queries,
  );
}
