import { useRpc } from "@get-bb/plugin-sdk/app";
import { useIsMutating, useMutation } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type { managementContract, ManagementInput, ManagementOutput } from "../../management-contract";
import { isErrorCode } from "../../core/errors";
import { healthKey, queries } from "../data/queries";
import { resourceKey } from "./resources";

const writeKey = ["webhooks", "write"] as const;
// Track only the busy flag. React Query retains mutation inputs after unmount.
let saving = false;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function setSaving(value: boolean) {
  saving = value;
  for (const listener of listeners) listener();
}
const isSaving = () => saving;

/** Webhook health and every trigger list, which show webhook bindings. Awaited, so callers see fresh data. */
function refreshWebhooks() {
  return Promise.all([
    queries.invalidateQueries({ queryKey: healthKey }),
    queries.invalidateQueries({ queryKey: ["project"] }),
  ]);
}

/**
 * Send credentials directly to the host and keep the request out of shared caches. A failure is
 * reported by its error code only, since any other failure text could repeat the request.
 */
export function useWebhookSave() {
  const rpc = useRpc<typeof managementContract>();
  const busy = useWebhookWriting();
  function save(
    input: ManagementInput<"webhooks.save">,
    callbacks: {
      onSuccess: (result: ManagementOutput<"webhooks.save">) => void;
      onError: (error: Error) => void;
    },
  ) {
    if (saving || busy) return;
    setSaving(true);
    async function send() {
      try {
        return await rpc.call("webhooks.save", input);
      } finally {
        await refreshWebhooks();
      }
    }
    void send()
      .then(callbacks.onSuccess, (cause: unknown) =>
        callbacks.onError(new Error(cause instanceof Error && isErrorCode(cause.message) ? cause.message : "unknown")),
      )
      .finally(() => setSaving(false));
  }
  return { save, busy };
}

export function useWebhookWrites() {
  const rpc = useRpc<typeof managementContract>();
  const enable = useMutation(
    {
      mutationKey: [...writeKey, "enable"],
      mutationFn: (input: ManagementInput<"webhooks.enable">) => rpc.call("webhooks.enable", input),
      onSettled: refreshWebhooks,
    },
    queries,
  );
  const remove = useMutation(
    {
      mutationKey: [...writeKey, "remove"],
      mutationFn: (input: ManagementInput<"webhooks.remove">) => rpc.call("webhooks.remove", input),
      onSettled: refreshWebhooks,
    },
    queries,
  );
  return { enable, remove };
}

/**
 * Connects one Sentry project through the Sentry CLI on the BB host. It counts as a webhook write,
 * so a dialog stays open until Sentry and BB agree, and also refreshes the project's named resources.
 */
export function useSentryConnect(projectId: string) {
  const rpc = useRpc<typeof managementContract>();
  return useMutation(
    {
      mutationKey: [...writeKey, "sentry.connect"],
      retry: false,
      mutationFn: (input: Omit<ManagementInput<"sentry.connect">, "projectId">) =>
        rpc.call("sentry.connect", {
          projectId,
          ...input,
        }),
      onSettled: () =>
        Promise.all([
          refreshWebhooks(),
          queries.invalidateQueries({ queryKey: ["sentry.organizations"] }),
          queries.invalidateQueries({ queryKey: resourceKey(projectId, "sentry.issue") }),
        ]),
    },
    queries,
  );
}

/** Whether any webhook write is in flight, such as one a dialog must not be closed during. */
export function useWebhookWriting() {
  const savingWebhook = useSyncExternalStore(subscribe, isSaving);
  const mutations = useIsMutating({ mutationKey: writeKey }, queries);
  return savingWebhook || mutations > 0;
}
