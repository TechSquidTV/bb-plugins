import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { contract, signals, request } from "./shared/contract";
import { TREE_CHANGED } from "./shared/workspace";

export const rpcContract = defineRpcContract({
  tree: { input: request, output: contract.run.output },
});
export default function workspaceTree(bb: BbPluginApi) {
  const host = bb.hosts.experimental_client({
    contract,
    experimental_signals: signals,
  });
  bb.onDispose(
    host.experimental_onSignal("changed", ({ payload }) => {
      bb.realtime.publish(TREE_CHANGED, payload.environmentId);
    }),
  );
  bb.rpc.register(rpcContract, {
    async tree({ threadId, environmentId, operation }) {
      const thread = await bb.sdk.threads.get({ threadId });
      if (thread.environmentId !== environmentId) throw new Error("The thread checkout changed. Reopen Explorer.");
      const env = await bb.sdk.environments.get({ environmentId });
      if (!env.path) throw new Error("The checkout is unavailable.");
      return host.call("run", { root: env.path, environmentId, operation }, { hostId: env.hostId });
    },
  });
}
