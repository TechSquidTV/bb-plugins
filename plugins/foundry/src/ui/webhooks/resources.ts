import { useRpc } from "@get-bb/plugin-sdk/app";
import { useMutation, useQuery } from "@tanstack/react-query";
import { managementContract } from "../../management-contract";
import { resourceKind } from "../../core/resources";
import { directoryOptions, queries } from "../data/queries";
import type { FormValues } from "../triggers/source";
import type { Resource, WebhookType } from "./kinds";

export const resourceKey = (projectId: string, type: WebhookType | "") =>
  ["resources.list", projectId, type && resourceKind(type)] as const;

export function useResources(projectId: string, type: WebhookType) {
  const rpc = useRpc<typeof managementContract>();
  return useQuery(
    {
      ...directoryOptions,
      enabled: Boolean(projectId),
      queryKey: resourceKey(projectId, type),
      queryFn: () => rpc.call("resources.list", { projectId, type }),
    },
    queries,
  );
}

/** Reads the project's GitHub repository name once per project. Failure only hides the hint. */
export function useDiscovery(projectId: string, enabled: boolean) {
  const rpc = useRpc<typeof managementContract>();
  return useQuery(
    {
      ...directoryOptions,
      retry: false,
      staleTime: Infinity,
      enabled: enabled && Boolean(projectId),
      queryKey: ["discovery.get", projectId] as const,
      queryFn: () => rpc.call("discovery.get", { projectId }),
    },
    queries,
  );
}

/** The saved (confirmed) resource whose label names this repository, ignoring case. */
export function savedRepository(items: readonly Resource[], fullName: string) {
  const name = fullName.toLowerCase();
  return items.find((item) => item.id !== undefined && item.label.toLowerCase() === name);
}

export function useResourceChanges(projectId: string, type: WebhookType) {
  const rpc = useRpc<typeof managementContract>();
  const onSettled = () => queries.invalidateQueries({ queryKey: resourceKey(projectId, type) });
  const save = useMutation(
    {
      mutationFn: ({ label, config }: { label: string; config: FormValues }) =>
        rpc.call("resources.save", { projectId, type, label, config }),
      onSettled,
    },
    queries,
  );
  const remove = useMutation(
    {
      mutationFn: (id: string) => rpc.call("resources.remove", { projectId, id }),
      onSettled,
    },
    queries,
  );
  return { save, remove };
}
