import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { contract, signals } from "./shared/contract";
import { run } from "./host/filesystem";
import { WatchPool } from "./host/watch";
const watches = new WatchPool();
export default experimental_defineHostEntry({
  contract,
  experimental_signals: signals,
  handlers: {
    async run({ root, environmentId, operation }, ctx) {
      const watching = operation.kind === "read" && (await watches.ensure(root, environmentId, ctx));
      return { ...(await run(root, operation)), watching };
    },
  },
  dispose: () => watches.dispose(),
});
