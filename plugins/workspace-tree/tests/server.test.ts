import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { test, onTestFinished } from "vite-plus/test";
import assert from "node:assert/strict";
import workspaceTree from "../src/server";
import { contract, tree, type Scope } from "../src/shared/contract";
import { emptyResult, TREE_CHANGED } from "../src/shared/workspace";

const operation = { kind: "read", expanded: [] } as const;
const source = (id: string, hostId: string, path: string, isDefault: boolean) => ({ id, hostId, path, isDefault });

async function explorer(sources: ReturnType<typeof source>[]) {
  const { bb, harness } = createFakePluginHost({
    pluginId: "workspace-tree",
    sdk: {
      projects: { get: async () => ({ sources }) },
      threads: { get: async ({ threadId }) => makeThreadResponse({ id: threadId, environmentId: "env" }) },
      environments: { get: async () => ({ path: "/checkout", hostId: "thread-host" }) },
    },
    experimental_callHostRpc: ({ input }) => emptyResult(contract.run.input.parse(input).root),
  });
  onTestFinished(() => harness.lifecycle.dispose());
  workspaceTree(bb);
  const read = async (scope: Scope) => tree.output.parse(await harness.behavior.callRpc("tree", { scope, operation }));
  return { harness, read };
}

test("the New thread screen browses the project's default folder on its machine", async () => {
  const { harness, read } = await explorer([source("a", "laptop", "/a", false), source("b", "server", "/b", true)]);
  const result = await read({ kind: "project", projectId: "proj" });
  assert.equal(result.root, "/b");
  assert.equal(result.hostId, "server");
  assert.deepEqual(
    harness.inspection.experimental_hostRpcCalls.map(({ method, input, hostId }) => ({ method, input, hostId })),
    [{ method: "run", input: { root: "/b", key: "project:proj", operation }, hostId: "server" }],
  );
});

test("a project without a folder reports it instead of reading a machine", async () => {
  const { harness, read } = await explorer([]);
  await assert.rejects(read({ kind: "project", projectId: "proj" }), /This project has no folder/);
  assert.equal(harness.inspection.experimental_hostRpcCalls.length, 0);
});

test("a thread browses its checkout only while it still owns it", async () => {
  const { harness, read } = await explorer([]);
  const result = await read({ kind: "thread", threadId: "thr", environmentId: "env" });
  assert.equal(result.hostId, "thread-host");
  assert.deepEqual(harness.inspection.experimental_hostRpcCalls[0]?.input, {
    root: "/checkout",
    key: "environment:env",
    operation,
  });
  await assert.rejects(read({ kind: "thread", threadId: "thr", environmentId: "moved" }), /checkout changed/);
});

test("host changes reach the clients watching that key", async () => {
  const { harness } = await explorer([]);
  await harness.behavior.experimental_emitHostSignal("server", "changed", { key: "project:proj" });
  assert.deepEqual(harness.inspection.realtimeSignals, [{ channel: TREE_CHANGED, payload: "project:proj" }]);
});
