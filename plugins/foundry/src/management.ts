import {
  experimental_PluginRpcRefusal,
  type BbPluginApi,
  type ExperimentalPluginRpcHandlerContext,
} from "@get-bb/plugin-sdk";
import { errors, isErrorCode, TriggerError } from "./core/errors";
import { orderedProjects } from "./core/views";
import { requireProject } from "./project";
import { githubRepository } from "./discovery";
import { managementContract } from "./management-contract";
import { z } from "zod";
import type { Sentry } from "./sentry";
import type { Workers } from "./execution/workers";
import type { Service } from "./service";

type Issue = NonNullable<ConstructorParameters<typeof experimental_PluginRpcRefusal>[0]["issues"]>[number];
const conditionIssues = z.object({ issues: z.array(z.object({ path: z.array(z.unknown()), message: z.string() })) });
const definitionShape = z.object({ type: z.string(), config: z.record(z.string(), z.unknown()) });
const nameConflict = z.object({ diff: z.object({ current: definitionShape, requested: definitionShape }) });
const templateField = z.object({ field: z.string() });

/** Allowlisted details as refusal issues. Paths name fields. Condition values never leave the server. */
function refusalIssues({ code, details }: TriggerError): Issue[] | undefined {
  const issues: Issue[] = [];
  if (code === "invalid_config") {
    const parsed = conditionIssues.safeParse(details);
    if (parsed.success)
      for (const { path, message } of parsed.data.issues)
        issues.push({
          path: path.flatMap((part) => (typeof part === "string" || typeof part === "number" ? [part] : [])),
          message,
        });
  } else if (code === "trigger_name_conflict") {
    const parsed = nameConflict.safeParse(details);
    if (parsed.success) {
      const { current, requested } = parsed.data.diff;
      const differs = "Differs from the existing trigger.";
      if (current.type !== requested.type) issues.push({ path: ["type"], message: differs });
      for (const key of new Set([...Object.keys(current.config), ...Object.keys(requested.config)]))
        if (JSON.stringify(current.config[key]) !== JSON.stringify(requested.config[key]))
          issues.push({ path: ["config", key], message: differs });
    }
  } else if (code === "invalid_template") {
    const parsed = templateField.safeParse(details);
    if (parsed.success) issues.push({ path: ["plan", parsed.data.field], message: errors[code].message });
  }
  return issues.length ? issues : undefined;
}

/** Thin client-only RPC adapter over the service. Expected failures become refusals named by code. */
export function registerManagement(bb: BbPluginApi, service: Service, sentry: Sentry, workers: Workers) {
  async function client<O>(
    projectId: string | null | undefined,
    ctx: ExperimentalPluginRpcHandlerContext,
    action: (project?: Awaited<ReturnType<typeof requireProject>>) => O | Promise<O>,
  ): Promise<O> {
    if (ctx.experimental_caller.kind !== "client") {
      throw new experimental_PluginRpcRefusal({ code: "forbidden", message: "client_caller_required" });
    }
    try {
      const project =
        typeof projectId === "string" ? await requireProject(bb, projectId, ctx.experimental_signal) : undefined;
      return await action(project);
    } catch (error) {
      if (error instanceof Error && isErrorCode(error.message)) {
        const issues = error instanceof TriggerError ? refusalIssues(error) : undefined;
        throw new experimental_PluginRpcRefusal({
          code: errors[error.message].kind,
          message: error.message,
          ...(issues && { issues }),
        });
      }
      throw new Error("management_failed");
    }
  }

  async function projects(projectId: string | null, ctx: ExperimentalPluginRpcHandlerContext) {
    if (projectId) return [projectId];
    return orderedProjects(await bb.sdk.projects.list({ includePersonal: true, signal: ctx.experimental_signal })).map(
      ({ id }) => id,
    );
  }

  bb.rpc.register(managementContract, {
    "workers.overview": (_, ctx) => client(null, ctx, async () => workers.overview(await projects(null, ctx))),
    "library.list": (_, ctx) => client(null, ctx, workers.library),
    "library.history": ({ name }, ctx) => client(null, ctx, () => workers.libraryHistory(name)),
    "library.save": ({ definition, expected }, ctx) =>
      client(null, ctx, () => workers.saveLibrary(definition, expected)),
    "library.pin": (input, ctx) => client(input.projectId, ctx, () => workers.pin(input)),
    "workers.approvals": (_, ctx) => client(null, ctx, async () => workers.approvals(await projects(null, ctx))),
    "workers.provenance": ({ projectId, threadId }, ctx) =>
      client(projectId, ctx, () => workers.provenance(projectId, threadId)),
    "workers.diff": ({ projectId, threadId }, ctx) =>
      client(projectId, ctx, () => workers.snapshot(projectId, threadId)),
    "workers.list": ({ projectId, before }, ctx) => client(projectId, ctx, () => workers.directory(projectId, before)),
    "workers.history": ({ projectId, name }, ctx) => client(projectId, ctx, () => workers.history(projectId, name)),
    "workers.lookup": ({ projectId, token }, ctx) => client(projectId, ctx, () => workers.lookup(projectId, token)),
    "workers.save": ({ projectId, definition, expected }, ctx) =>
      client(projectId, ctx, () => workers.save(projectId, definition, expected)),
    "workers.destination": (input, ctx) => client(input.projectId, ctx, () => workers.destination(input)),
    "workers.run": (input, ctx) => client(input.projectId, ctx, () => workers.run(input)),
    "workers.unbind": (input, ctx) => client(input.projectId, ctx, () => workers.unbind(input)),
    "workers.bind": (input, ctx) => client(input.projectId, ctx, () => workers.bind(input)),
    "factory.primary": (input, ctx) => client(input.projectId, ctx, () => workers.primary(input)),
    "factory.sync": ({ projectId, approval }, ctx) => client(projectId, ctx, () => workers.sync(projectId, approval)),
    "factory.export": ({ projectId }, ctx) => client(projectId, ctx, () => workers.export(projectId)),
    "factory.import": ({ projectId, files, approval, webhookId }, ctx) =>
      client(projectId, ctx, () => workers.importTree(projectId, files, approval, webhookId)),
    "discovery.get": ({ projectId }, ctx) =>
      client(projectId, ctx, (project) => ({
        githubRepository: githubRepository(project?.gitRemoteUrl),
      })),
    "webhooks.list": (_, ctx) => client(null, ctx, service.hooks.directory),
    "webhooks.save": (input, ctx) =>
      client(null, ctx, async () => {
        const available = new Set(await projects(null, ctx));
        if (input.settings.scopes.some((s) => !available.has(s.projectId))) throw new TriggerError("project_not_found");
        return service.hooks.save(input);
      }),
    "webhooks.enable": (input, ctx) => client(null, ctx, () => service.hooks.enable(input)),
    "webhooks.remove": (input, ctx) => client(null, ctx, () => service.hooks.remove(input)),
    "feed.pending": ({ projectId }, ctx) =>
      client(projectId, ctx, async () => service.feed.pending(await projects(projectId, ctx))),
    "feed.list": (input, ctx) =>
      client(input.projectId, ctx, async () => service.feed.list(await projects(input.projectId, ctx), input)),
    "sentry.organizations": (_, ctx) =>
      client(null, ctx, async () => ({
        organizations: await sentry.organizations(ctx.experimental_signal),
        gatewayOrigin: (await service.hooks.origin()) ?? null,
      })),
    "sentry.projects": ({ organization }, ctx) =>
      client(null, ctx, async () => ({ projects: await sentry.projects(organization, ctx.experimental_signal) })),
    "sentry.connect": (input, ctx) =>
      client(input.projectId, ctx, () => sentry.connect(input, ctx.experimental_signal)),
    "resources.list": ({ projectId, type }, ctx) =>
      client(projectId, ctx, () => service.resources.list(projectId, type)),
    "resources.save": (input, ctx) => client(input.projectId, ctx, () => service.resources.save(input)),
    "resources.remove": ({ projectId, id }, ctx) =>
      client(projectId, ctx, () => service.resources.remove(projectId, id)),
    "tasks.projects": ({ projectId }, ctx) => client(projectId, ctx, () => service.tasks.projects(projectId)),
    "tasks.search": (input, ctx) => client(input.projectId, ctx, () => service.tasks.search(input)),
    "tasks.dismiss": (input, ctx) => client(input.projectId, ctx, () => service.tasks.dismiss(input)),
    "tasks.create": (input, ctx) => client(input.projectId, ctx, () => service.tasks.create(input)),
    "tasks.presets": (_, ctx) => client(null, ctx, service.tasks.presets),
    "tasks.dispatch": (input, ctx) => client(input.projectId, ctx, () => service.tasks.dispatch(input)),
    "manage.nextRuns": (input, ctx) => client(null, ctx, () => service.nextRuns(input)),
    "manage.status": (_, ctx) => client(null, ctx, service.status),
    "manage.pause": ({ paused }, ctx) => client(null, ctx, () => service.pause(paused)),
    "manage.list": ({ projectId, search, status, limit, cursor, type }, ctx) =>
      client(projectId, ctx, async () => {
        return service.list(await projects(projectId, ctx), search, status, limit, cursor, type);
      }),
    "manage.detail": ({ projectId, triggerId }, ctx) =>
      client(projectId, ctx, () => {
        try {
          return service.show(projectId, triggerId);
        } catch (error) {
          if (error instanceof TriggerError && error.code === "trigger_not_found") return null;
          throw error;
        }
      }),
    "manage.create": ({ projectId, ...input }, ctx) =>
      client(projectId, ctx, () => service.create(projectId, input, false)),
    "manage.edit": ({ projectId, triggerId, revision, config, seenGrants, plan, webhookId }, ctx) =>
      client(projectId, ctx, () => service.edit(projectId, triggerId, revision, config, seenGrants, plan, webhookId)),
    "manage.activation": ({ projectId, triggerId, revision, enabled, confirmAutomatic, confirmAgent }, ctx) =>
      client(projectId, ctx, () =>
        service.setEnabled(projectId, triggerId, revision, enabled, confirmAutomatic, confirmAgent),
      ),
    "manage.archive": ({ projectId, triggerId, revision, archived }, ctx) =>
      client(projectId, ctx, () => service.archive(projectId, triggerId, revision, archived)),
    "manage.discard": ({ projectId, triggerId, revision }, ctx) =>
      client(projectId, ctx, () => service.discard(projectId, triggerId, revision)),
    "manage.test": ({ projectId, triggerId, revision, eventId }, ctx) =>
      client(projectId, ctx, () => {
        const { triggerId: _id, ...result } = service.test(projectId, triggerId, revision, eventId);
        return result;
      }),
    "manage.events": ({ projectId, triggerId, limit, cursor }, ctx) =>
      client(projectId, ctx, () => service.events(projectId, triggerId, limit, cursor)),
    "manage.activity": ({ projectId, triggerId, view, limit, cursor }, ctx) =>
      client(projectId, ctx, () => service.activity(projectId, triggerId, view, limit, cursor, true)),
    "manage.inspect": ({ projectId, triggerId, eventId }, ctx) =>
      client(projectId, ctx, () => service.inspect(projectId, triggerId, eventId)),
    "manage.previewGrant": ({ projectId, triggerId, revision, pluginId }, ctx) =>
      client(projectId, ctx, () =>
        service.previewGrant(projectId, triggerId, revision, pluginId, ctx.experimental_signal),
      ),
    "manage.grant": ({ projectId, triggerId, revision, pluginId }, ctx) =>
      client(projectId, ctx, () => service.grant(projectId, triggerId, revision, pluginId, ctx.experimental_signal)),
    "manage.revoke": ({ projectId, triggerId, subscriptionId }, ctx) =>
      client(projectId, ctx, () => {
        const { subscriptionId: revoked } = service.revoke(projectId, subscriptionId, triggerId);
        return { subscriptionId: revoked };
      }),
  });
}
