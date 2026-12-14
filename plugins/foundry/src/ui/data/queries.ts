import type { managementContract } from "../../management-contract";
import { orderedProjects } from "../../core/views";
import type { PluginRpcResult } from "@get-bb/plugin-sdk/app";
import { useRpc, useSdk, useRealtime } from "@get-bb/plugin-sdk/app";
import { focusManager, QueryClient, useQuery } from "@tanstack/react-query";

export type Result<M extends keyof typeof managementContract> = PluginRpcResult<(typeof managementContract)[M]>;
export const queries = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
// Slots pass this client directly instead of using a provider, so mount it once to receive focus and
// reconnect events. Stale active queries then refetch on focus unless they set refetchOnWindowFocus or
// staleTime. React Query only watches visibility. Also treat a visible window regaining focus as focus.
queries.mount();
focusManager.setEventListener((handleFocus) => {
  if (typeof window === "undefined") return;
  const listener = () => handleFocus();
  window.addEventListener("focus", listener);
  window.addEventListener("visibilitychange", listener);
  return () => {
    window.removeEventListener("focus", listener);
    window.removeEventListener("visibilitychange", listener);
  };
});
export const healthKey = ["health"] as const;
export const statusKey = ["status"] as const;
export const projectKey = (id: string | null) => ["project", id] as const;
export const detailKey = (projectId: string, triggerId: string) =>
  [...projectKey(projectId), "detail", triggerId] as const;
export const pageSize = 25;

export function refreshProject(id: string) {
  void queries.invalidateQueries({ queryKey: projectKey(id) });
  void queries.invalidateQueries({ queryKey: projectKey(null) });
}

export type Project = Pick<NonNullable<ReturnType<typeof useProjects>["data"]>[number], "id" | "name">;

export function useProjects(enabled: boolean) {
  const sdk = useSdk();
  return useQuery(
    {
      enabled,
      queryKey: ["projects"],
      queryFn: async () => orderedProjects(await sdk.projects.list({ includePersonal: true })),
      staleTime: 15_000,
    },
    queries,
  );
}

export function useStatus(enabled = true) {
  const rpc = useRpc<typeof managementContract>();
  return useQuery({ enabled, queryKey: statusKey, queryFn: () => rpc.call("manage.status", {}) }, queries);
}

export function useDetail(projectId: string, triggerId: string) {
  const rpc = useRpc<typeof managementContract>();
  return useQuery(
    {
      queryKey: detailKey(projectId, triggerId),
      queryFn: () => rpc.call("manage.detail", { projectId, triggerId }),
    },
    queries,
  );
}

/** Refresh trigger, status and health queries when the server reports a change. */
export function useRealtimeRefresh() {
  useRealtime("changed", () => {
    void queries.invalidateQueries({ queryKey: ["project"] });
    void queries.invalidateQueries({ queryKey: statusKey });
    void queries.invalidateQueries({ queryKey: healthKey }, { cancelRefetch: false });
  });
}

/** Directory lookups change rarely, so they refresh on explicit retry rather than on focus or reconnect. */
export const directoryOptions = { refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

/** Tasks trackers linked to a BB project. */
export function useTrackers(projectId: string, enabled = true) {
  const rpc = useRpc<typeof managementContract>();
  return useQuery(
    {
      ...directoryOptions,
      queryKey: ["tasks.projects", projectId],
      enabled: enabled && Boolean(projectId),
      staleTime: 30_000,
      queryFn: () => rpc.call("tasks.projects", { projectId }),
    },
    queries,
  );
}
