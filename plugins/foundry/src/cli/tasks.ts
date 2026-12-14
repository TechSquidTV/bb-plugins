import { cliCommand, type PluginCliCommand } from "@get-bb/plugin-sdk";
import type { Service } from "../service";
import { event, json, pageOptions, ref, revision, run, type projectCommands } from "./options";

const taskActionOptions = {
  revision,
  event,
  confirm: { type: "boolean", description: "Approve this action for the selected firing" },
} as const;
const requireConfirmation = [{ kind: "at-least-one", options: ["confirm"] }] as const;

/** Commands that read Tasks or act on one recorded firing through its Tasks plan. */
export function taskCommands(
  service: Service,
  projectCommand: ReturnType<typeof projectCommands>,
): Record<string, PluginCliCommand> {
  const firing = (projectId: string, triggerId: string, options: { revision: number; event: string }) =>
    ({ projectId, triggerId, revision: options.revision, eventId: options.event, confirm: true }) as const;

  return {
    "tasks projects": projectCommand({
      options: {},
      summary: "List Tasks trackers linked to this BB project",
      run: async (projectId) => ({ projects: await service.tasks.projects(projectId) }),
    }),
    "tasks search": projectCommand({
      summary: "Search a linked tracker for an optional reference task",
      options: {
        tracker: { type: "string", required: true, description: "Tracker ID from tasks projects" },
        search: { type: "string", default: "", description: "Search query (up to 128 characters)" },
        cursor: pageOptions.cursor,
      },
      run: (projectId, { options }) =>
        service.tasks.search({
          projectId,
          trackerId: options.tracker,
          search: options.search,
          ...(options.cursor !== undefined && { cursor: options.cursor }),
        }),
    }),
    "tasks presets": cliCommand({
      summary: "List Tasks dispatch presets and their current fingerprints",
      options: { json },
      run: ({ options }) => run(async () => ({ presets: await service.tasks.presets() }), options.json),
    }),
    "tasks create": projectCommand({
      summary: "Create a task for a recorded firing using its Tasks plan",
      positionals: ref,
      options: taskActionOptions,
      constraints: requireConfirmation,
      run: (projectId, { options, positionals }) =>
        service.tasks.create(firing(projectId, positionals.trigger, options)),
    }),
    "tasks dismiss": projectCommand({
      summary: "Dismiss a pending task proposal for a firing",
      positionals: ref,
      options: taskActionOptions,
      constraints: requireConfirmation,
      run: (projectId, { options, positionals }) =>
        service.tasks.dismiss(firing(projectId, positionals.trigger, options)),
    }),
    "tasks dispatch": projectCommand({
      summary: "Dispatch a task created from a firing with a reviewed preset",
      positionals: ref,
      options: {
        ...taskActionOptions,
        preset: { type: "string", required: true, description: "Preset ID from tasks presets" },
        fingerprint: {
          type: "string",
          required: true,
          description: "Fingerprint of the reviewed preset from tasks presets",
        },
      },
      constraints: requireConfirmation,
      run: (projectId, { options, positionals }) =>
        service.tasks.dispatch({
          ...firing(projectId, positionals.trigger, options),
          presetId: options.preset,
          fingerprint: options.fingerprint,
        }),
    }),
  };
}
