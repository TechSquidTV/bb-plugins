import { z } from "zod";
import type { PluginBbSdk } from "@get-bb/plugin-sdk";
import { tasksPluginId } from "../src/tasks/gateway";

export type TasksHandlers = Record<string, (input: Record<string, unknown>) => unknown>;
export type TasksCall = { method: string; input: unknown };

/**
 * A fake BB Tasks plugin. `callRpc` answers each Tasks method from `handlers`, parses the reply with
 * the caller's schema and records every call in `calls` and its method name in `methods`. Another plugin or an unknown method fails the test.
 */
export function fakeTasks(handlers: TasksHandlers) {
  const calls: TasksCall[] = [];
  const methods: string[] = [];
  const callRpc: PluginBbSdk["plugins"]["callRpc"] = async ({ pluginId, method, input, outputSchema }) => {
    if (pluginId !== tasksPluginId) throw new Error("Unexpected plugin " + pluginId);
    calls.push({ method, input });
    methods.push(method);
    const handler = handlers[method];
    if (!handler) throw new Error("Unexpected Tasks RPC " + method);
    return outputSchema.parse(await handler(z.record(z.string(), z.unknown()).parse(input ?? {})));
  };
  return { callRpc, calls, methods };
}
