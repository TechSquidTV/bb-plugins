import type { Workers } from "../execution/workers";
import { repository } from "../factory/repository";
import { permissionMode } from "../core/preset";
import { files, invocation, type Files } from "../factory/contract";
import { TriggerError } from "../core/errors";
import { cliCommand, defineCli } from "@get-bb/plugin-sdk";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { sources } from "../core/sources";
import { triggerStatus } from "../core/views";
import type { Sentry } from "../sentry";
import type { Service } from "../service";
import {
  conditions,
  event,
  json,
  pageOptions,
  parsePlan,
  planOption,
  projectCommands,
  ref,
  revision,
  run,
  template,
  webhook,
  where,
} from "./options";
import { sentryCommands } from "./sentry";
import { taskCommands } from "./tasks";

const confirmAutomatic = {
  type: "boolean",
  description: "Approve automatic task creation on future matches",
} as const;

/** Narrow a --files argument. Its text is never echoed, whatever is wrong with it. */
function parseFiles(text: string): Files {
  try {
    return files.parse(JSON.parse(text));
  } catch {
    throw new TriggerError("unsupported_factory");
  }
}

/** The host authenticates CLI requests. The SDK does not forward a caller role. */
export function registerCli(bb: BbPluginApi, service: Service, sentry: Sentry, workers: Workers): void {
  const projectCommand = projectCommands(bb);

  const archive = (archived: boolean) =>
    projectCommand({
      summary: archived
        ? "Archive a trigger and suspend recording and reads"
        : "Restore an archived trigger as disabled",
      positionals: ref,
      options: { revision },
      run: (projectId, { options, positionals }) =>
        service.archive(projectId, positionals.trigger, options.revision, archived),
    });

  const activation = (enabled: boolean) =>
    projectCommand({
      summary: enabled ? "Enable a trigger revision" : "Disable a trigger",
      positionals: ref,
      options: {
        revision: { ...revision, required: enabled },
        ...(enabled && {
          "confirm-automatic": confirmAutomatic,
          "confirm-agent": { ...confirmAutomatic, description: "Approve running the pinned agent on future matches" },
        }),
      },
      run: (projectId, { options, positionals }) =>
        service.setEnabled(
          projectId,
          positionals.trigger,
          options.revision,
          enabled,
          options["confirm-automatic"] === true,
          options["confirm-agent"] === true,
        ),
    });

  const globalPause = (paused: boolean) =>
    cliCommand({
      summary: paused ? "Pause matching and reads in every project" : "Resume matching and reads in every project",
      options: { json },
      run: ({ options }) => run(() => ({ scope: "global", ...service.pause(paused) }), options.json),
    });

  bb.cli.register(
    defineCli({
      name: "foundry",
      summary: "Manage reusable workers, runs and event automations",
      commands: {
        "library list": cliCommand({
          summary: "List global worker definitions and their latest revisions",
          options: { json },
          run: ({ options }) => run(() => ({ workers: workers.library() }), options.json),
        }),
        "workers list": projectCommand({
          summary: "List project workers",
          options: {},
          run: (projectId) => ({ workers: workers.list(projectId) }),
        }),
        "runs list": projectCommand({
          summary: "Show recent worker requests and outcomes",
          options: {},
          run: async (projectId) => ({ runs: (await workers.directory(projectId)).runs }),
        }),
        "factory sync": projectCommand({
          summary: "Preview a repository worker tree or approve its exact reviewed digest",
          options: { approve: { type: "string", description: "Token from the reviewed preview" } },
          run: (projectId, { options }) => workers.sync(projectId, options.approve),
        }),
        "factory export": projectCommand({
          summary: "Export OFS files as a path-to-text map or create .foundry in the default project source",
          options: { write: { type: "boolean", description: "Create .foundry without overwriting files" } },
          run: async (projectId, { options }) => {
            const tree = workers.export(projectId);
            return options.write ? (await repository(bb, projectId)).write(tree) : { files: tree };
          },
        }),
        "factory import": projectCommand({
          summary: "Validate an OFS worker tree. Use --approve <token> to install in an empty project",
          options: {
            files: { type: "string", description: "JSON path-to-text map. Defaults to .foundry in the project source" },
            webhook,
            approve: { type: "string", description: "Install the exact reviewed import using its token" },
          },
          run: async (projectId, { options }) =>
            workers.importTree(
              projectId,
              options.files === undefined ? await (await repository(bb, projectId)).read() : parseFiles(options.files),
              options.approve,
              options.webhook,
            ),
        }),
        "workers run": projectCommand({
          summary: "Run a reviewed worker with explicit permissions at its saved destination",
          positionals: [{ name: "worker", required: true, description: "Worker name" }],
          options: {
            revision,
            library: { type: "boolean", description: "Run a library revision without adding it to the project" },
            permission: {
              type: "enum",
              values: permissionMode.options,
              required: true,
              description: "Permission mode",
            },
            request: { type: "string", required: true, description: "Specific work to do" },
            id: { type: "string", required: true, description: "Unique request UUID, reuse for retries" },
            provision: { type: "boolean", description: "Allow creation of the saved new machine for this run" },
            confirm: { type: "boolean", description: "Approve this execution" },
          },
          constraints: [{ kind: "at-least-one", options: ["confirm"] }],
          run: async (projectId, { options, positionals }) => {
            const input = invocation.safeParse({
              projectId,
              name: positionals.worker,
              ...(options.library && { library: true }),
              revision: options.revision,
              provision: !!options.provision,
              permissionMode: options.permission,
              request: options.request,
              requestId: options.id,
              confirm: true,
              origin: { kind: "manual" },
            });
            if (!input.success) throw new TriggerError("invalid_worker_request");
            return { run: await workers.run(input.data) };
          },
        }),
        status: cliCommand({
          summary: "Show global pause state",
          options: { json },
          run: ({ options }) => run(() => ({ scope: "global", ...service.status() }), options.json),
        }),
        pause: globalPause(true),
        resume: globalPause(false),
        sources: cliCommand({
          summary: "List event types",
          options: { json },
          run: ({ options }) => run(() => ({ sources: service.sources() }), options.json),
        }),
        describe: cliCommand({
          summary: "Describe an event type, its condition fields and a sample",
          positionals: [
            { name: "type", description: `Event type: ${sources.map(({ type }) => type).join(", ")}`, required: true },
          ],
          options: { json },
          run: ({ options, positionals }) => run(() => service.describe(positionals.type), options.json),
        }),
        catalog: cliCommand({
          summary: "List bundled trigger templates",
          options: { json, search: { type: "string", description: "Words that must all appear in the template" } },
          run: ({ options }) => run(() => ({ templates: service.catalog(options.search) }), options.json),
        }),
        schedule: cliCommand({
          summary: "Preview the next five UTC runs of a cron expression",
          options: {
            json,
            cron: { type: "string", required: true, description: "Five fields: minute hour day month weekday" },
            "time-zone": { type: "string", default: "UTC", description: "IANA time zone (default UTC)" },
          },
          run: ({ options }) =>
            run(
              () => ({ nextRuns: service.nextRuns({ cron: options.cron, timeZone: options["time-zone"] }) }),
              options.json,
            ),
        }),
        webhooks: cliCommand({
          summary: "List webhook IDs, allowed resources and delivery status",
          options: { json },
          run: ({ options }) => run(service.hooks.directory, options.json),
        }),
        create: projectCommand({
          summary: "Create a disabled trigger from an event type or a catalog template",
          description:
            "With --template, --where overrides the template's starting values. Repeating an identical create returns the existing trigger.",
          positionals: [{ name: "name", description: "Project-scoped trigger name", required: true }],
          options: {
            where,
            webhook,
            plan: planOption,
            on: { type: "string", description: "Event type from sources" },
            template: {
              type: "string",
              placeholder: "id[@version]",
              description: "Catalog template; defaults to its latest version",
            },
          },
          constraints: [{ kind: "exactly-one", options: ["on", "template"] }],
          run: (projectId, { options, positionals }) => {
            const plan = parsePlan(options.plan);
            return service.create(
              projectId,
              {
                name: positionals.name,
                webhookId: options.webhook,
                config: conditions(options.where),
                ...(options.on !== undefined && { type: options.on }),
                ...(options.template !== undefined && { template: template(options.template) }),
                ...(plan !== undefined && { plan }),
              },
              true,
            );
          },
        }),
        edit: projectCommand({
          summary: "Change conditions or the Tasks plan as a new disabled revision",
          description:
            "Each --where replaces one field. field= clears an optional field. Without --plan or --clear-plan, the plan is kept. Grants on the old revision are suspended.",
          positionals: ref,
          options: {
            revision,
            where,
            webhook,
            plan: planOption,
            "clear-plan": { type: "boolean", description: "Remove the Tasks plan from the new revision" },
            preview: { type: "boolean", description: "Show the change and affected subscriptions" },
          },
          constraints: [{ kind: "at-most-one", options: ["plan", "clear-plan"] }],
          run: async (projectId, { options, positionals }) => {
            const plan = options["clear-plan"] ? null : parsePlan(options.plan);
            const changes = conditions(options.where);
            return options.preview
              ? service.previewEdit(projectId, positionals.trigger, options.revision, changes, plan, options.webhook)
              : service.edit(
                  projectId,
                  positionals.trigger,
                  options.revision,
                  changes,
                  undefined,
                  plan,
                  options.webhook,
                );
          },
        }),
        archive: archive(true),
        restore: archive(false),
        enable: activation(true),
        disable: activation(false),
        show: projectCommand({
          options: {},
          summary: "Show a trigger, its Tasks plan, template, subscriptions and next scheduled runs",
          positionals: ref,
          run: (projectId, { positionals }) => service.show(projectId, positionals.trigger),
          note: ({ subscriptions, plan }) =>
            subscriptions.length || plan ? undefined : "No subscriptions. History only.",
        }),
        list: projectCommand({
          summary: "List triggers in a project",
          options: {
            ...pageOptions,
            search: { type: "string", default: "", description: "Part of a trigger name" },
            status: { type: "enum", values: triggerStatus.options, default: "all", description: "Filter by state" },
          },
          run: (projectId, { options }) => {
            const { items, nextCursor, paused } = service.list(
              [projectId],
              options.search,
              options.status,
              options.limit,
              options.cursor,
            );
            return { paused, items, nextCursor };
          },
        }),
        test: projectCommand({
          summary: "Preview whether a sample or retained event would fire. Records nothing",
          positionals: ref,
          options: {
            event: { type: "string", description: "Retained event ID; run events to find one" },
            sample: { type: "boolean", description: "Use a sample that satisfies the conditions" },
          },
          constraints: [{ kind: "exactly-one", options: ["event", "sample"] }],
          run: (projectId, { options, positionals, flag }) => {
            const result = service.test(projectId, positionals.trigger, undefined, options.event);
            const next =
              result.reason === "disabled"
                ? `bb foundry enable ${positionals.trigger} --revision ${result.revision}${flag}`
                : undefined;
            return { ...result, ...(next && { next }) };
          },
        }),
        discard: projectCommand({
          summary: "Discard a disabled draft with no grants or retained firings",
          positionals: ref,
          options: { revision },
          run: (projectId, { options, positionals }) =>
            service.discard(projectId, positionals.trigger, options.revision),
        }),
        activity: projectCommand({
          summary: "List recorded decisions, newest first",
          positionals: ref,
          options: { ...pageOptions, firings: { type: "boolean", description: "Only decisions that fired" } },
          run: (projectId, { options, positionals }) =>
            service.activity(
              projectId,
              positionals.trigger,
              options.firings ? "firings" : "decisions",
              options.limit,
              options.cursor,
            ),
        }),
        inspect: projectCommand({
          summary: "Show the recorded evidence for one event: event, compared fields, duplicates and firing",
          positionals: ref,
          options: { event },
          run: (projectId, { options, positionals }) => service.inspect(projectId, positionals.trigger, options.event),
        }),
        events: projectCommand({
          summary: "List retained events of the trigger's type in its project",
          positionals: ref,
          options: pageOptions,
          run: (projectId, { options, positionals }) =>
            service.events(projectId, positionals.trigger, options.limit, options.cursor),
        }),
        subscribe: projectCommand({
          summary: "Preview or confirm an installed plugin's read grant for a trigger revision",
          positionals: ref,
          options: {
            revision,
            plugin: { type: "string", required: true, description: "Recipient plugin ID" },
            preview: { type: "boolean", description: "Show recipient, data fields and starting position" },
            confirm: { type: "boolean", description: "Grant access after owner approval" },
          },
          constraints: [{ kind: "exactly-one", options: ["preview", "confirm"] }],
          run: async (projectId, { options, positionals }, ctx) => {
            const args = [projectId, positionals.trigger, options.revision, options.plugin, ctx.signal] as const;
            return {
              confirmed: options.confirm,
              ...(options.confirm ? await service.grant(...args) : await service.previewGrant(...args)),
            };
          },
        }),
        unsubscribe: projectCommand({
          options: {},
          summary: "Revoke a plugin's read grant",
          positionals: [{ name: "subscription", description: "Subscription ID", required: true }],
          run: (projectId, { positionals }) => service.revoke(projectId, positionals.subscription),
        }),
        ...taskCommands(service, projectCommand),
        ...sentryCommands(sentry, projectCommand),
      },
    }),
  );
}
