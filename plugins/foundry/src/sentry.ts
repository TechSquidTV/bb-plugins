import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { requireProject } from "./project";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { TriggerError, type ErrorCode } from "./core/errors";
import { webhookId } from "./core/model";
import type { Scope } from "./core/webhooks";
import {
  integrationBody,
  parseEach,
  sentryApp,
  sentryAppName,
  sentryInstallation,
  sentryOrganization,
  sentryProject,
  type SentryConnectInput,
  type SentrySetupResult,
} from "./core/sentry";
import type { WebhookStore } from "./ports";
import type { Service } from "./service";

/** Why the Sentry CLI could not answer. Raw output and errors never leave the runner. */
export class SentryCliFailure extends Error {
  constructor(readonly reason: "missing" | "auth" | "failed") {
    super("sentry_cli_" + reason);
    this.name = "SentryCliFailure";
  }
}

/**
 * Runs one Sentry CLI command and returns its standard output. Tests replace it. The default runs the
 * binary directly, never through a shell, so arguments are never interpreted.
 */
export type SentryRun = (
  command: string,
  args: readonly string[],
  options: { input?: string; signal?: AbortSignal | undefined },
) => Promise<string>;

const timeout = 30_000;
/** Sentry answers 100 entries a page. Ten pages bound a list read. */
const maxPages = 10;
/** `sentry api --json` wraps the response body and adds a cursor while more pages follow. */
const login = z.object({ authenticated: z.boolean(), host: z.url({ protocol: /^https?$/ }) });
const page = z.object({
  status: z.int().min(100).max(599),
  body: z.unknown(),
  pagination: z
    .object({
      nextCursor: z
        .string()
        .regex(/^\w[\w:.-]{0,199}$/)
        .nullish(),
    })
    .optional(),
});
const apiIdentity = z.object({ auth: z.object({ scopes: z.array(z.string()) }) });
const rotatedSecret = sentryApp.pick({ clientSecret: true });
const recoverableApp = sentryApp.extend({
  // Sentry hides the original secret five minutes after creation.
  clientSecret: sentryApp.shape.clientSecret.nullable(),
  uuid: z.uuid(),
  name: z.string(),
  status: z.literal("internal"),
  isDisabled: z.literal(false),
  events: z.tuple([z.literal("issue")]),
  scopes: z.tuple([z.literal("event:read")]),
  webhookUrl: z.string(),
});
const maxBuffer = 4 * 1024 * 1024;

// The CLI exits nonzero for HTTP failures but still writes the status to JSON stdout.
export function cliFailure(code: number | string | undefined, killed: boolean) {
  if (code === "ENOENT" || code === "EACCES") return new SentryCliFailure("missing");
  if (code === 13) return new TriggerError("sentry_host");
  if (typeof code === "number" && code >= 10 && code < 20) return new SentryCliFailure("auth");
  if (code === 31 || (killed && code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"))
    return new TriggerError("sentry_timeout");
  if (code === 32) return new TriggerError("sentry_rate_limited");
  if (code === 252 || code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return new TriggerError("sentry_invalid_response");
  return new SentryCliFailure("failed");
}

const runSentry: SentryRun = (command, args, { input, signal }) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      command,
      args,
      // Cached GETs can hide a just-created installation or a changed OAuth grant.
      {
        env: { ...process.env, SENTRY_NO_CACHE: "1" },
        timeout,
        maxBuffer,
        encoding: "utf8",
        windowsHide: true,
        ...(signal && { signal }),
      },
      (error, stdout) => {
        if (!error) return resolve(stdout);
        const failure = cliFailure(error.code ?? undefined, !!error.killed && !signal?.aborted);
        if (args[0] === "api" && failure instanceof SentryCliFailure && failure.reason === "failed" && stdout.trim()) {
          try {
            const result = page.safeParse(JSON.parse(stdout));
            if (result.success && result.data.status >= 400) return resolve(stdout);
          } catch {
            // Never expose CLI output, even if the response was truncated.
          }
        }
        reject(failure);
      },
    );
    child.stdin?.on("error", () => {
      /* A child that exits early closes stdin. The exit status reports the failure. */
    });
    child.stdin?.end(input ?? "");
  });

/** Where to look for the CLI when no path is configured: PATH first, then its default install locations. */
function candidates(configured: string) {
  if (configured) return [configured];
  return ["sentry", join(homedir(), ".local", "bin", "sentry"), "/opt/homebrew/bin/sentry", "/usr/local/bin/sentry"];
}

const cliPath = z.union([z.literal(""), z.string().max(1024).refine(isAbsolute, "Enter an absolute path.")]);

function failure(error: unknown): never {
  if (error instanceof TriggerError) throw error;
  if (error instanceof SentryCliFailure) {
    if (error.reason === "missing") throw new TriggerError("sentry_cli_missing");
    if (error.reason === "auth") throw new TriggerError("sentry_auth_required");
  }
  throw new TriggerError("sentry_request_failed");
}

function parseJson(stdout: string): unknown {
  // A request without a response body, such as a delete, prints nothing.
  if (!stdout.trim()) return null;
  try {
    return JSON.parse(stdout);
  } catch {
    throw new TriggerError("sentry_invalid_response");
  }
}

export type Sentry = ReturnType<typeof createSentry>;

/**
 * Sets up Sentry issue webhooks through the Sentry CLI on the BB host. Runs only when a person asks,
 * from the panel or the CLI, never from a listener. The client secret goes from the CLI's output to
 * the credential store and is never returned, logged or stored in SQLite.
 */
export function createSentry(
  bb: BbPluginApi,
  hooks: WebhookStore,
  resources: Pick<Service["resources"], "save" | "list">,
  run: SentryRun = runSentry,
) {
  const settings = bb.settings.define({
    sentryCli: {
      type: "string",
      label: "Sentry CLI path (optional absolute path)",
      description: "Leave empty to find sentry on PATH or in its default install locations.",
      default: "",
      experimental_schema: cliPath,
    },
  });

  async function sentry(args: readonly string[], signal?: AbortSignal, input?: string) {
    const configured = cliPath.safeParse((await settings.get()).sentryCli?.trim() ?? "");
    let last: unknown = new SentryCliFailure("missing");
    for (const command of candidates(configured.success ? configured.data : "")) {
      try {
        return parseJson(await run(command, args, { signal, ...(input !== undefined && { input }) }));
      } catch (error) {
        last = error;
        if (!(error instanceof SentryCliFailure && error.reason === "missing")) break;
      }
    }
    if (!signal?.aborted)
      bb.log.warn(
        last instanceof SentryCliFailure ? `Sentry CLI request failed (${last.reason}).` : "Sentry CLI request failed.",
      );
    return failure(last);
  }

  async function request(
    path: string,
    signal?: AbortSignal,
    options: { cursor?: string; method?: "POST" | "DELETE"; body?: ReturnType<typeof integrationBody> } = {},
  ) {
    const { cursor, method, body } = options;
    const response = page.safeParse(
      await sentry(
        [
          "api",
          path,
          "--json",
          ...(cursor ? ["--cursor", cursor] : []),
          ...(method ? ["--method", method] : []),
          ...(body ? ["--input", "-"] : []),
        ],
        signal,
        body && JSON.stringify(body),
      ),
    );
    if (!response.success) throw new TriggerError("sentry_invalid_response");
    const { status } = response.data;
    if (status >= 200 && status < 300) return response.data;
    let code: ErrorCode = "sentry_request_failed";
    if (status === 401) code = "sentry_auth_required";
    else if (status === 403) code = "sentry_denied";
    else if (status === 404 && path.endsWith("/sentry-app-installations/")) code = "sentry_installations_unavailable";
    else if (status === 404 && path.startsWith("projects/")) code = "sentry_project_not_found";
    else if (status === 429) code = "sentry_rate_limited";
    else if (status === 408 || status === 504) code = "sentry_timeout";
    else if (status >= 500) code = "sentry_unavailable";
    else if (method === "POST" && body) code = "sentry_create_rejected";
    bb.log.warn(`Sentry API request failed (HTTP ${status}, ${code}).`);
    throw new TriggerError(code);
  }

  // The CLI may route organization-relative requests to a regional server that
  // does not serve integration endpoints. Use the signed-in server for those.
  async function integrationBase(signal?: AbortSignal) {
    const result = login.safeParse(
      await sentry(["auth", "status", "--json", "--fields", "host,authenticated"], signal),
    );
    if (!result.success) throw new TriggerError("sentry_invalid_response");
    if (!result.data.authenticated) throw new TriggerError("sentry_auth_required");
    const url = new URL(result.data.host);
    if (url.username || url.password || url.search || url.hash) throw new TriggerError("sentry_host");
    return url.href.replace(/\/$/, "") + "/api/0/";
  }

  // Only creation needs organization write access. If the server cannot report scopes,
  // let the create endpoint decide instead of guessing from a generic CLI error.
  async function checkCreationScope(signal?: AbortSignal) {
    const identity = apiIdentity.safeParse(
      await request("/", signal)
        .then(({ body }) => body)
        .catch((error: Error) => {
          if (error instanceof TriggerError && error.code === "sentry_request_failed" && !signal?.aborted) return null;
          throw error;
        }),
    );
    if (!identity.success) return;
    const { scopes } = identity.data.auth;
    if (!scopes.includes("org:write") && !scopes.includes("org:admin")) throw new TriggerError("sentry_scope_required");
  }

  async function organizations(signal?: AbortSignal) {
    return parseEach(
      sentryOrganization,
      await sentry(["org", "list", "--json", "--fields", "slug,name", "--limit", "100"], signal),
    );
  }

  async function projects(organization: string, signal?: AbortSignal) {
    return parseEach(
      sentryProject,
      await sentry(
        ["project", "list", organization + "/", "--json", "--fields", "id,slug,name", "--limit", "1000"],
        signal,
      ),
    );
  }

  /** Every page of a list endpoint, so an entry past the first hundred is not missed. */
  async function pages<T extends z.ZodType>(schema: T, path: string, signal?: AbortSignal) {
    const items: z.output<T>[] = [];
    const seen = new Set<string>();
    const entries = z.array(schema);
    let cursor: string | undefined;
    for (let read = 0; read < maxPages; read++) {
      const answer = await request(path, signal, cursor ? { cursor } : {});
      const parsed = entries.safeParse(answer.body);
      if (!parsed.success) throw new TriggerError("sentry_list_incomplete");
      items.push(...parsed.data);
      cursor = answer.pagination?.nextCursor || undefined;
      if (!cursor) return items;
      if (seen.has(cursor)) break;
      seen.add(cursor);
    }
    throw new TriggerError("sentry_list_incomplete");
  }

  function installations(base: string, organization: string, signal?: AbortSignal) {
    return pages(sentryInstallation, base + `organizations/${organization}/sentry-app-installations/`, signal);
  }

  // A previous create can succeed even if its installation lookup and rollback fail.
  // Only resume an installation tied to this gateway and the exact Foundry-generated ID.
  async function recover(
    base: string,
    installed: z.output<typeof sentryInstallation>[],
    url: string,
    signal?: AbortSignal,
  ) {
    const prefix = url.slice(0, url.lastIndexOf("/") + 1);
    let match: { target: NonNullable<SentryConnectInput["rotate"]>; clientSecret: string | null } | undefined;
    for (const { app, status, uuid } of installed) {
      if (!/^bb-foundry-[a-f0-9]{8}(?:-|$)/.test(app.slug)) continue;
      const { body } = await request(base + `sentry-apps/${app.slug}/`, signal);
      const destination = z.object({ webhookUrl: z.string() }).safeParse(body);
      if (!destination.success) throw new TriggerError("sentry_recovery_conflict");
      if (!destination.data.webhookUrl.startsWith(prefix)) continue;
      const id = webhookId.safeParse(destination.data.webhookUrl.slice(prefix.length));
      const parsed = recoverableApp.safeParse(body);
      if (
        match ||
        !id.success ||
        !parsed.success ||
        status !== "installed" ||
        parsed.data.uuid !== app.uuid ||
        parsed.data.slug !== app.slug ||
        parsed.data.name !== `BB Foundry ${id.data.slice(0, 8)}` ||
        hooks.find(id.data)
      )
        throw new TriggerError("sentry_recovery_conflict");
      match = { target: { id: id.data, installationId: uuid, slug: app.slug }, clientSecret: parsed.data.clientSecret };
    }
    return match;
  }

  // A lost response may mean the old secret was already invalidated. Never retry automatically.
  async function rotateSecret(base: string, slug: string) {
    try {
      const response = await request(base + `sentry-apps/${slug}/rotate-secret/`, undefined, { method: "POST" });
      const rotated = rotatedSecret.safeParse(response.body);
      if (rotated.success) return rotated.data.clientSecret;
    } catch (error) {
      if (
        error instanceof TriggerError &&
        !["sentry_timeout", "sentry_invalid_response", "sentry_unavailable", "sentry_request_failed"].includes(
          error.code,
        )
      )
        throw error;
    }
    throw new TriggerError("sentry_rotation_unconfirmed");
  }

  /** One project by numeric ID, asked for directly so a long project list cannot hide it. */
  async function project(organization: string, id: string, signal?: AbortSignal) {
    const answer = await request(`projects/${organization}/${id}/`, signal);
    const found = sentryProject.safeParse(answer.body);
    if (!found.success || found.data.id !== id) throw new TriggerError("sentry_invalid_response");
    return found.data;
  }

  /**
   * Best effort: remove the integration a failed setup left behind. When the create request never
   * answered, its slug is unknown, so the integration is found by the unique name it was given.
   */
  async function rollback(base: string, organization: string, name: string, slug?: string) {
    try {
      const slugs = slug
        ? [slug]
        : (await pages(sentryAppName, base + `organizations/${organization}/sentry-apps/`))
            .filter((app) => app.name === name)
            .map((app) => app.slug);
      for (const leftover of slugs) await request(base + `sentry-apps/${leftover}/`, undefined, { method: "DELETE" });
      return true;
    } catch {
      bb.log.warn("Could not remove a Sentry integration left by a failed setup. Check Custom Integrations in Sentry.");
      return false;
    }
  }

  // One setup at a time, so two requests for the same organization cannot both create an integration.
  let queue: Promise<unknown> = Promise.resolve();
  function connect(input: SentryConnectInput, signal?: AbortSignal): Promise<SentrySetupResult> {
    const result = queue.then(() => setup(input, signal));
    queue = result.catch(() => undefined);
    return result;
  }

  async function setup(input: SentryConnectInput, signal?: AbortSignal): Promise<SentrySetupResult> {
    const { projectId, organization } = input;
    await requireProject(bb, projectId, signal);
    const chosen = await Promise.all(
      [...new Set(input.sentryProjectIds)].map((id) => project(organization, id, signal)),
    );
    const base = await integrationBase(signal);
    const installed = await installations(base, organization, signal);
    const known = new Set(installed.map(({ uuid }) => uuid));
    const scopesFor = (installationId: string): Scope[] =>
      chosen.map(({ id }) => ({
        projectId,
        type: "sentry.issue",
        config: { installationId, sentryProjectId: id },
      }));

    // One webhook per organization: reuse the one whose installation belongs to this organization.
    const existing = hooks
      .list()
      .flatMap((hook) =>
        hook.settings.provider === "sentry"
          ? hook.settings.scopes.flatMap((scope) =>
              scope.type === "sentry.issue" && known.has(scope.config.installationId)
                ? [{ hook, installationId: scope.config.installationId }]
                : [],
            )
          : [],
      )[0];

    let webhook: { id: string; generation: number };
    let installationId: string;
    let created = false;
    if (existing) {
      if (input.rotate) throw new TriggerError("sentry_recovery_conflict");
      const { hook } = existing;
      installationId = existing.installationId;
      // Enabling it here would resume delivery for every project on it, so that stays the user's choice.
      // Refusing before any write also keeps a webhook without a usable secret unchanged.
      if (!hook.enabled) throw new TriggerError("sentry_webhook_disabled");
      const present = new Set(hook.settings.scopes.map((scope) => JSON.stringify(scope)));
      const added = scopesFor(installationId).filter((scope) => !present.has(JSON.stringify(scope)));
      if (hook.settings.scopes.length + added.length > 100) throw new TriggerError("webhook_scope_limit");
      webhook = added.length
        ? hooks.save({
            target: { id: hook.id, generation: hook.generation },
            settings: { ...hook.settings, scopes: [...hook.settings.scopes, ...added] },
          })
        : { id: hook.id, generation: hook.generation };
    } else {
      const newId = randomUUID();
      const url = await hooks.publicUrl(newId, input.gatewayOrigin);
      if (!url) throw new TriggerError("webhook_origin_required");
      const recovered = await recover(base, installed, url, signal);
      const { rotate } = input;
      if (
        rotate &&
        (recovered?.target.id !== rotate.id ||
          recovered.target.installationId !== rotate.installationId ||
          recovered.target.slug !== rotate.slug ||
          recovered.clientSecret !== null)
      )
        throw new TriggerError("sentry_recovery_conflict");

      if (!recovered || rotate) await checkCreationScope(signal);
      const id = recovered?.target.id ?? newId;
      const name = `BB Foundry ${id.slice(0, 8)}`;
      let slug: string | undefined;
      let saved: { id: string; generation: number } | undefined;
      // From here the caller's cancellation is ignored: setup finishes, or removes what it created.
      try {
        let clientSecret: string;
        if (recovered) {
          installationId = recovered.target.installationId;
          if (recovered.clientSecret !== null) clientSecret = recovered.clientSecret;
          else {
            if (!rotate) return { rotationRequired: recovered.target };
            clientSecret = await rotateSecret(base, rotate.slug);
          }
        } else {
          const response = await request(base + "sentry-apps/", undefined, {
            method: "POST",
            body: integrationBody(organization, name, url),
          });
          const app = sentryApp.safeParse(response.body);
          if (!app.success) throw new TriggerError("sentry_invalid_response");
          slug = app.data.slug;
          const installation = (await installations(base, organization)).find(
            (candidate) => candidate.app.slug === slug,
          );
          if (!installation) throw new TriggerError("sentry_installation_missing");
          installationId = installation.uuid;
          clientSecret = app.data.clientSecret;
          created = true;
        }
        saved = hooks.save(
          {
            settings: { label: `Sentry ${organization}`, provider: "sentry", scopes: scopesFor(installationId) },
            secret: clientSecret,
          },
          { id },
        );
        webhook = hooks.enable({ ...saved, enabled: true });
      } catch (error) {
        // A rejected create cannot leave an integration behind. A lost response can.
        const rejected =
          !slug &&
          error instanceof TriggerError &&
          [
            "sentry_cli_missing",
            "sentry_auth_required",
            "sentry_host",
            "sentry_denied",
            "sentry_rate_limited",
            "sentry_create_rejected",
          ].includes(error.code);
        let cleaned = !!recovered || rejected || (await rollback(base, organization, name, slug));
        if (saved) {
          try {
            hooks.remove(saved);
          } catch {
            cleaned = false;
            bb.log.warn(
              "Could not remove the webhook left by a failed Sentry setup. Remove it in Catalog → Integrations.",
            );
          }
        }
        if (!cleaned) throw new TriggerError("sentry_cleanup_failed");
        throw error;
      }
    }

    // Name the projects so pickers show slugs. A name the user already gave stays, and a full
    // resource list only skips the names.
    const named = new Set(
      resources
        .list(projectId, "sentry.issue")
        .items.flatMap((item) => ("id" in item ? [JSON.stringify(item.config)] : [])),
    );
    for (const { id, slug } of chosen) {
      const config = { installationId, sentryProjectId: id };
      if (named.has(JSON.stringify(config))) continue;
      try {
        // A slug can be longer than a label.
        resources.save({ projectId, type: "sentry.issue", label: slug.slice(0, 80), config });
      } catch (error) {
        if (!(error instanceof TriggerError && error.code === "resource_limit")) throw error;
      }
    }
    return {
      webhook,
      installationId,
      created,
      projects: chosen.map(({ id, slug }) => ({ id, slug })),
    };
  }

  return { organizations, projects, connect };
}
