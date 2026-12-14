import type { PluginRpcTestHandlers } from "@get-bb/plugin-sdk/testing/app";
import { managementContract } from "../src/management-contract";

export type ManagementHandlers = PluginRpcTestHandlers<typeof managementContract>;

function complete(handlers: Partial<ManagementHandlers>): handlers is ManagementHandlers {
  return Object.keys(managementContract).every((key) => typeof Reflect.get(handlers, key) === "function");
}

/** Handlers for every management method. A method without an override fails the test when called. */
export function managementHandlers(overrides: Partial<ManagementHandlers> = {}): ManagementHandlers {
  const unexpected = Object.fromEntries(
    Object.keys(managementContract).map((method) => [
      method,
      () => {
        throw new Error("Unexpected call to " + method);
      },
    ]),
  );
  const handlers = { ...unexpected, ...overrides };
  if (!complete(handlers)) throw new Error("Missing RPC handler");
  return handlers;
}
