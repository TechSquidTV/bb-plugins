import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { contract, signals, tree, type Scope } from "./shared/contract";
import { TREE_CHANGED, watchKey } from "./shared/workspace";

export const rpcContract = defineRpcContract({ tree });
export default function workspaceTree(bb: BbPluginApi) {
  const host = bb.hosts.experimental_client({
    contract,
    experimental_signals: signals,
  });
  bb.onDispose(
    host.experimental_onSignal("changed", ({ payload }) => {
      bb.realtime.publish(TREE_CHANGED, payload.key);
    }),
  );
  // Look the folder up on every call: a thread can change checkout, a project its default folder.
  async function folder(scope: Scope) {
    if (scope.kind === "project") {
      const { sources } = await bb.sdk.projects.get({ projectId: scope.projectId });
      const source = sources.find((s) => s.isDefault) ?? sources[0];
      if (!source) throw new Error("This project has no folder.");
      return source;
    }
    const thread = await bb.sdk.threads.get({ threadId: scope.threadId });
    if (thread.environmentId !== scope.environmentId) throw new Error("The thread checkout changed. Reopen Explorer.");
    const env = await bb.sdk.environments.get({ environmentId: scope.environmentId });
    if (!env.path) throw new Error("The checkout is unavailable.");
    return { path: env.path, hostId: env.hostId };
  }
  bb.rpc.register(rpcContract, {
    async tree({ scope, operation }) {
      const { path, hostId } = await folder(scope);
      const result = await host.call("run", { root: path, key: watchKey(scope), operation }, { hostId });
      return { ...result, hostId };
    },
  });
}
