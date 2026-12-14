import { cliCommand, type PluginCliCommand } from "@get-bb/plugin-sdk";
import type { z } from "zod";
import { TriggerError } from "../core/errors";
import { sentryConnectInput, sentrySlug } from "../core/sentry";
import type { Sentry } from "../sentry";
import { json, run, type projectCommands } from "./options";

const organization = {
  type: "string",
  required: true,
  description: "Sentry organization slug from sentry orgs",
} as const;

/** Narrow command-line input with the schema the RPC uses, before any of it reaches the Sentry CLI. */
function narrow<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new TriggerError("sentry_input_invalid");
  return parsed.data;
}

/** Sentry setup through the Sentry CLI on the BB host. */
export function sentryCommands(
  sentry: Sentry,
  projectCommand: ReturnType<typeof projectCommands>,
): Record<string, PluginCliCommand> {
  return {
    "sentry orgs": cliCommand({
      summary: "List Sentry organizations the Sentry CLI can see",
      options: { json },
      run: ({ options }, ctx) =>
        run(async () => ({ organizations: await sentry.organizations(ctx.signal) }), options.json),
    }),
    "sentry projects": cliCommand({
      summary: "List projects of a Sentry organization with their numeric IDs",
      options: { json, organization },
      run: ({ options }, ctx) =>
        run(
          async () => ({ projects: await sentry.projects(narrow(sentrySlug, options.organization), ctx.signal) }),
          options.json,
        ),
    }),
    "sentry connect": projectCommand({
      summary: "Connect Sentry projects to this BB project through the organization's webhook",
      description:
        "Reuses the organization's enabled Foundry webhook, or creates and enables a Sentry internal integration pointed at the public webhook gateway. The client secret goes straight to the credential store.",
      options: {
        organization,
        "sentry-project": {
          type: "string",
          repeatable: true,
          required: true,
          placeholder: "id",
          description: "Numeric Sentry project ID from sentry projects; repeat for more",
        },
      },
      run: async (projectId, { options }, ctx) => {
        const result = await sentry.connect(
          narrow(sentryConnectInput, {
            projectId,
            organization: options.organization,
            sentryProjectIds: options["sentry-project"],
          }),
          ctx.signal,
        );
        if ("rotationRequired" in result) throw new TriggerError("sentry_secret_hidden");
        return result;
      },
    }),
  };
}
