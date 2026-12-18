/**
 * The RPC the tip card in bb's UI calls to learn whether to offer the Sentry
 * dashboard. The UI imports the contract as a type only.
 */
import { experimental_PluginRpcRefusal, type BbPluginApi, type PluginRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const none = z.strictObject({});
const tip = z.strictObject({ show: z.boolean() });

/** Called by bb's UI only: the server refuses other plugins. */
export const dashboardContract = {
  /** Show the tip once traces reached Sentry and until it is dismissed. */
  "dashboard.tip": { input: none, output: tip },
  /** Never show the tip again. */
  "dashboard.dismissTip": { input: none, output: tip },
} satisfies PluginRpcContract;

/** Set once the user dismissed the tip or acted on it. */
const DISMISSED_KEY = "dashboard-tip-dismissed";

interface Deps {
  /** Turns Sentry accepted so far. */
  turnsSent: () => Promise<number>;
}

type Caller = { experimental_caller: { kind: string } };

function requireClient({ experimental_caller }: Caller): void {
  if (experimental_caller.kind !== "client") {
    throw new experimental_PluginRpcRefusal({ code: "forbidden", message: "client_caller_required" });
  }
}

export function registerDashboardRpc(bb: Pick<BbPluginApi, "rpc" | "storage">, deps: Deps): void {
  const kv = bb.storage.kv;
  bb.rpc.register(dashboardContract, {
    async "dashboard.tip"(_, ctx) {
      requireClient(ctx);
      if ((await kv.get<boolean>(DISMISSED_KEY)) === true) return { show: false };
      return { show: (await deps.turnsSent()) > 0 };
    },
    async "dashboard.dismissTip"(_, ctx) {
      requireClient(ctx);
      await kv.set(DISMISSED_KEY, true);
      return { show: false };
    },
  });
}
