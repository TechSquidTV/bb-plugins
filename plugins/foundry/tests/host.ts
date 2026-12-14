import { experimental_BbHttpError, experimental_PluginRpcCallError } from "@get-bb/plugin-sdk";
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { z } from "zod";
import { managementContract } from "../src/management-contract";
import { retainedEvent } from "../src/core/views";
import { onTestFinished } from "vite-plus/test";
import { createFoundryClient } from "../src/client";
import triggers from "../src/server";
import type { SentryRun } from "../src/sentry";
import { installedPlugins, projectId, projects } from "./fixtures";

export const cliResult = z.looseObject({
  error: z.looseObject({ code: z.string(), message: z.string(), hint: z.string().optional() }).optional(),
});
export const eventList = z.object({ items: retainedEvent.array() });

export function startHost(options: { sentry?: SentryRun } = {}) {
  const start = (bb: Parameters<typeof triggers>[0]) => triggers(bb, options);
  let host = createFakePluginHost({
    pluginId: "foundry",
    sdk: {
      projects: {
        list: async () => [...projects],
        get: async ({ projectId }) => {
          const project = projects.find(({ id }) => id === projectId);
          if (!project)
            throw new experimental_BbHttpError({ status: 404, code: "not_found", message: "No project", body: null });
          return project;
        },
      },
      plugins: { list: async () => ({ plugins: installedPlugins }) },
      threads: { get: async ({ threadId }) => makeThreadResponse({ id: threadId, projectId }) },
    },
  });
  onTestFinished(() => host.harness.lifecycle.dispose());
  start(host.bb);

  type Contract = typeof managementContract;
  function manage<M extends keyof Contract>(
    method: M,
    input: z.input<Contract[M]["input"]>,
  ): Promise<z.output<Contract[M]["output"]>>;
  async function manage(method: keyof Contract, input: object) {
    const output = await host.harness.behavior.callRpc(method, input, { experimental_caller: { kind: "client" } });
    return managementContract[method].output.parse(output);
  }

  return {
    get harness() {
      return host.harness;
    },
    manage,
    reload: async () => {
      host = await host.harness.lifecycle.reload(start);
    },
    cli: (...argv: string[]) => host.harness.behavior.runCli([...argv, "--json"], { projectId }),
    /** Run a JSON command and return its parsed output, failing the test on a non-zero exit. */
    json: async (...argv: string[]) => {
      const result = await host.harness.behavior.runCli([...argv, "--json"], { projectId });
      if (result.exitCode !== 0) throw new Error(result.stdout || result.stderr);
      return cliResult.parse(JSON.parse(result.stdout));
    },
    /** Run a command expected to fail and return its error envelope. */
    error: async (...argv: string[]) => {
      const result = await host.harness.behavior.runCli([...argv, "--json"], { projectId });
      if (result.exitCode === 0) throw new Error("Expected failure: " + argv.join(" "));
      return cliResult.required().parse(JSON.parse(result.stdout)).error;
    },
    emit: (id: string, providerId = "codex", project = projectId, parentThreadId: string | null = null) =>
      host.harness.behavior.emitThreadEvent("thread.created", {
        thread: makeThreadResponse({
          id,
          providerId,
          parentThreadId,
          projectId: project,
          createdAt: Date.now(),
          title: "PRIVATE_TITLE",
          environmentId: "PRIVATE_ENV",
        }),
      }),
    consumer: readerFixture(() => host),
  };
}

// The harness throws the frontend error. The server SDK transports conflicts
// in a BbHttpError, including any recovery positions supplied by Foundry.
export function readerFixture(current: () => ReturnType<typeof createFakePluginHost>) {
  return (pluginId: string) => {
    const target = createFakePluginHost({
      pluginId,
      sdk: {
        plugins: {
          async callRpc({ pluginId: destination, method, input, outputSchema }) {
            const host = current();
            if (destination !== host.bb.pluginId) throw new Error("Unexpected destination");
            try {
              const result = await host.harness.behavior.callRpc(method, input, {
                experimental_caller: { kind: "plugin", pluginId },
              });
              return outputSchema.parse(result);
            } catch (error) {
              if (!(error instanceof experimental_PluginRpcCallError) || error.code !== "conflict") throw error;
              const { code, message, issues } = error;
              throw new experimental_BbHttpError({
                status: 409,
                code,
                message,
                body: { ok: false, error: { code, message, issues } },
              });
            }
          },
        },
      },
    });
    onTestFinished(() => target.harness.lifecycle.dispose());
    return createFoundryClient(target.bb);
  };
}
