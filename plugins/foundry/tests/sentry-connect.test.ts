import { expect, it } from "vite-plus/test";
import { z } from "zod";
import { sentryConnectResult } from "../src/core/sentry";
import { cliFailure, SentryCliFailure, type SentryRun } from "../src/sentry";
import { projectId } from "./fixtures";
import { startHost } from "./host";
import { signSentry } from "./webhook-fixture";

const secret = "fixture-only-client-secret-0123456789";
const installation = "b2ad44c3-f121-4e32-aad0-9691d1526b4f";
const base = "https://sentry.test/api/0/";
const origin = "https://hooks.test:8443";

type Call = { command: string; args: readonly string[]; input?: string | undefined };

const defaultProjects = [
  { id: "007", slug: "web", name: "Web", firstEvent: null },
  { id: 42, slug: "api", name: "API" },
];

/** A stand-in for the Sentry CLI. Lists carry extra fields that Foundry must drop. */
function fakeSentry(
  overrides: {
    fail?: (call: Call) => SentryCliFailure | undefined;
    scopes?: string[];
    reply?: (call: Call) => string | undefined;
    installs?: boolean;
    /** The create request reaches Sentry but its answer is lost. */
    lostAnswer?: boolean;
    /** Installations on earlier pages, as `sentry api --json` wraps them, before the real ones. */
    earlierPages?: number;
    projects?: { id: string | number; slug: string; name: string }[];
  } = {},
) {
  const calls: Call[] = [];
  const apps: { slug: string; name: string }[] = [];
  const sentryProjects = overrides.projects ?? defaultProjects;
  const run: SentryRun = async (command, args, { input }) => {
    const call = { command, args, input };
    calls.push(call);
    const failed = overrides.fail?.(call);
    if (failed) throw failed;
    const reply = overrides.reply?.(call);
    if (reply !== undefined) return reply;
    const [verb, endpoint = ""] = args;
    if (verb === "auth") return JSON.stringify({ authenticated: true, host: "https://sentry.test" });
    const target = endpoint.startsWith(base) ? endpoint.slice(base.length) : endpoint;
    const answer = (body: object | string, status = 200) => JSON.stringify({ status, body });
    if (verb === "org") return JSON.stringify([{ slug: "acme", name: "Acme", require2FA: true, token: "PRIVATE" }]);
    if (verb === "project") return JSON.stringify({ data: sentryProjects, pagination: {} });
    if (verb !== "api") throw new SentryCliFailure("failed");
    if (target === "/") return answer({ auth: { scopes: overrides.scopes ?? ["org:write"] } });
    const single = /^projects\/acme\/(\d+)\/$/.exec(target);
    if (single) {
      const found = sentryProjects.find(({ id }) => String(id) === single[1]);
      if (!found) return answer("", 404);
      return answer({ ...found, organization: { slug: "acme" } });
    }
    if (target === "sentry-apps/") {
      // Let other requests interleave, as a real request would.
      await new Promise((resolve) => setTimeout(resolve, 5));
      const { name } = z.object({ name: z.string() }).parse(JSON.parse(input ?? ""));
      apps.push({ slug: `bb-foundry-${apps.length + 1}`, name });
      if (overrides.lostAnswer) throw new SentryCliFailure("failed");
      return answer({ slug: apps.at(-1)?.slug, clientSecret: secret, uuid: "app-uuid", author: "PRIVATE" });
    }
    if (target === "organizations/acme/sentry-apps/") return answer(apps);
    if (target === "organizations/acme/sentry-app-installations/") {
      const real =
        overrides.installs === false
          ? []
          : apps.map(({ slug }) => ({ uuid: installation.toUpperCase(), app: { slug } }));
      if (!overrides.earlierPages) return answer(real);
      const cursor = args.includes("--cursor") ? Number(args[args.indexOf("--cursor") + 1]?.split(":")[1]) : 0;
      const last = cursor >= overrides.earlierPages;
      return JSON.stringify({
        status: 200,
        body: last
          ? real
          : [{ uuid: `00000000-0000-4000-8000-00000000000${cursor}`, app: { slug: `other-${cursor}` } }],
        ...(!last && { pagination: { nextCursor: `100:${cursor + 1}:0` } }),
      });
    }
    const removed = /^sentry-apps\/([\w-]+)\/$/.exec(target);
    if (removed && args.includes("DELETE")) {
      apps.splice(
        apps.findIndex(({ slug }) => slug === removed[1]),
        1,
      );
      // A delete answers without a body.
      return answer("", 204);
    }
    throw new SentryCliFailure("failed");
  };
  return { run, calls, apps, posts: () => calls.filter(({ args }) => args.includes("POST")) };
}

function setup(fake = fakeSentry()) {
  const host = startHost({ sentry: fake.run });
  return { host, fake, rpc: host.manage };
}

function deliver(host: ReturnType<typeof startHost>, webhookId: string, signingKey = secret) {
  const body = JSON.stringify({
    action: "created",
    installation: { uuid: installation },
    data: { issue: { id: "99", project: { id: "007" } } },
  });
  return host.harness.behavior.fetchHttp("POST", "/webhook", {
    body,
    headers: {
      "content-type": "application/json",
      "sentry-hook-resource": "issue",
      "sentry-hook-signature": signSentry(signingKey, body),
      "x-foundry-webhook": webhookId,
    },
  });
}

it("lists organizations and projects with only slugs, names and IDs", async () => {
  const { host, rpc } = setup();
  expect(await host.json("sentry", "orgs")).toEqual({ organizations: [{ slug: "acme", name: "Acme" }] });
  expect(await rpc("sentry.projects", { organization: "acme" })).toEqual({
    projects: [
      { id: "007", slug: "web", name: "Web" },
      { id: "42", slug: "api", name: "API" },
    ],
  });
});

it("creates an integration, stores its secret, enables the webhook and accepts a signed delivery", async () => {
  const { host, fake, rpc } = setup();
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const result = sentryConnectResult
    .loose()
    .parse(await host.json("sentry", "connect", "--organization", "acme", "--sentry-project", "007"));
  expect(result).toMatchObject({ projectId, installationId: installation, created: true });

  expect(fake.calls.some(({ args }) => args[1] === base + "organizations/acme/sentry-app-installations/")).toBe(true);
  const [post] = fake.posts();
  expect(post?.args).toEqual(["api", base + "sentry-apps/", "--json", "--method", "POST", "--input", "-"]);
  expect(JSON.parse(post?.input ?? "")).toMatchObject({
    organization: "acme",
    isInternal: true,
    scopes: ["event:read"],
    events: ["issue"],
    webhookUrl: `${origin}/hooks/${result.webhook.id}`,
  });
  // The secret travels on stdout only, never in arguments.
  expect(fake.calls.flatMap(({ args }) => args).join(" ")).not.toContain(secret);

  const [hook] = await rpc("webhooks.list", {});
  expect(hook).toMatchObject({
    id: result.webhook.id,
    enabled: true,
    settings: {
      provider: "sentry",
      label: "Sentry acme",
      scopes: [{ projectId, type: "sentry.issue", config: { installationId: installation, sentryProjectId: "007" } }],
    },
  });
  expect(JSON.stringify(hook)).not.toContain(secret);
  expect(await rpc("resources.list", { projectId, type: "sentry.issue" })).toMatchObject({
    items: [{ label: "web", config: { installationId: installation, sentryProjectId: "007" } }],
  });

  expect((await deliver(host, result.webhook.id)).status).toBe(204);
  expect((await deliver(host, result.webhook.id, "fixture-only-wrong-secret")).status).toBe(401);
  await host.reload();
  expect((await deliver(host, result.webhook.id)).status).toBe(204);
});

it("explains missing organization write access before creating anything", async () => {
  const { host, fake, rpc } = setup(fakeSentry({ scopes: ["org:read", "project:admin"] }));
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  expect(await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007")).toMatchObject({
    code: "sentry_scope_required",
  });
  await expect(
    rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: ["007"] }),
  ).rejects.toMatchObject({ message: "sentry_scope_required" });
  expect(fake.posts()).toHaveLength(0);
  expect(await rpc("webhooks.list", {})).toEqual([]);
});

it("leaves creation to Sentry when the scope lookup is unavailable", async () => {
  const { host, rpc } = setup(
    fakeSentry({
      fail: ({ args }) => (args[1] === "/" ? new SentryCliFailure("failed") : undefined),
    }),
  );
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  expect(await rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: ["007"] })).toMatchObject({
    created: true,
  });
});

it("reuses the organization's webhook for more projects without creating another integration", async () => {
  const { host, fake, rpc } = setup(fakeSentry({ scopes: ["org:admin"] }));
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const first = sentryConnectResult
    .loose()
    .parse(await host.json("sentry", "connect", "--organization", "acme", "--sentry-project", "007"));
  const second = await rpc("sentry.connect", {
    projectId: "proj_other",
    organization: "acme",
    sentryProjectIds: ["42", "007"],
  });
  expect(second).toMatchObject({ webhook: { id: first.webhook.id, generation: 3 }, created: false });
  expect(fake.posts()).toHaveLength(1);
  const [hook] = await rpc("webhooks.list", {});
  expect(hook?.settings.scopes.map((scope) => scope.projectId)).toEqual([projectId, "proj_other", "proj_other"]);
  // Connecting the same pair again changes nothing.
  expect(await rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: ["007"] })).toMatchObject({
    webhook: { generation: 3 },
  });
  expect(fake.calls.filter(({ args }) => args[1] === "/")).toHaveLength(1);
});

it("refuses before contacting Sentry when the gateway origin, project or BB project is missing", async () => {
  const { host, fake, rpc } = setup();
  expect(await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007")).toMatchObject({
    code: "webhook_origin_required",
  });
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  await expect(
    rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: ["999"] }),
  ).rejects.toMatchObject({ message: "sentry_project_not_found" });
  await expect(
    rpc("sentry.connect", { projectId: "missing", organization: "acme", sentryProjectIds: ["007"] }),
  ).rejects.toMatchObject({ code: "not_found", message: "project_not_found" });
  expect(fake.posts()).toHaveLength(0);
  expect(await rpc("webhooks.list", {})).toEqual([]);
});

it("removes a just-created integration when setup cannot finish", async () => {
  const fake = fakeSentry({ installs: false });
  const { host, rpc } = setup(fake);
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  expect(await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007")).toMatchObject({
    code: "sentry_installation_missing",
  });
  expect(fake.calls.at(-1)?.args).toEqual(["api", base + "sentry-apps/bb-foundry-1/", "--json", "--method", "DELETE"]);
  expect(fake.apps).toEqual([]);
  expect(await rpc("webhooks.list", {})).toEqual([]);
});

it("finds and removes the integration by name when the create request never answers", async () => {
  const fake = fakeSentry({ lostAnswer: true });
  const { host, rpc } = setup(fake);
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  expect(await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007")).toMatchObject({
    code: "sentry_request_failed",
  });
  expect(fake.calls.slice(-2).map(({ args }) => args)).toEqual([
    ["api", base + "organizations/acme/sentry-apps/", "--json"],
    ["api", base + "sentry-apps/bb-foundry-1/", "--json", "--method", "DELETE"],
  ]);
  expect(fake.apps).toEqual([]);
  expect(await rpc("webhooks.list", {})).toEqual([]);
});

it("creates one integration when two connects for an organization arrive together", async () => {
  const { host, fake, rpc } = setup();
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const connect = (target: string, id: string) =>
    rpc("sentry.connect", { projectId: target, organization: "acme", sentryProjectIds: [id] });
  const [first, second] = await Promise.all([connect(projectId, "007"), connect("proj_other", "42")]);
  expect(first).toMatchObject({ created: true });
  expect(second).toMatchObject({ created: false });
  expect(fake.posts()).toHaveLength(1);
  expect(await rpc("webhooks.list", {})).toHaveLength(1);
});

it("does not look for an integration to remove when the CLI never ran", async () => {
  const fake = fakeSentry({
    fail: ({ args }) => (args.includes("POST") ? new SentryCliFailure("auth") : undefined),
  });
  const { host } = setup(fake);
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  expect(await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007")).toMatchObject({
    code: "sentry_auth_required",
  });
  expect(fake.calls.at(-1)?.args).toContain("POST");
});

it("explains a missing CLI and a missing login, and tries default install locations", async () => {
  const missing = fakeSentry({ fail: () => new SentryCliFailure("missing") });
  const { host } = setup(missing);
  expect(await host.error("sentry", "orgs")).toMatchObject({ code: "sentry_cli_missing" });
  expect(missing.calls.map(({ command }) => command)).toEqual([
    "sentry",
    expect.stringMatching(/\/\.local\/bin\/sentry$/),
    "/opt/homebrew/bin/sentry",
    "/usr/local/bin/sentry",
  ]);

  const unauthenticated = fakeSentry({ fail: () => new SentryCliFailure("auth") });
  const { rpc } = setup(unauthenticated);
  await expect(rpc("sentry.organizations", {})).rejects.toMatchObject({ message: "sentry_auth_required" });
  expect(unauthenticated.calls).toHaveLength(1);
});

it("uses only the configured CLI path when one is set", async () => {
  const { host, fake } = setup();
  await host.harness.behavior.setSettings({ sentryCli: "/opt/tools/sentry" });
  await host.json("sentry", "orgs");
  expect(fake.calls.map(({ command }) => command)).toEqual(["/opt/tools/sentry"]);
});

it("refuses plugin callers", async () => {
  const { host } = setup();
  await expect(
    host.harness.behavior.callRpc(
      "sentry.organizations",
      {},
      { experimental_caller: { kind: "plugin", pluginId: "x" } },
    ),
  ).rejects.toMatchObject({ code: "forbidden" });
});

it("narrows command-line input before it reaches the Sentry CLI", async () => {
  const { host, fake } = setup();
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  for (const organization of ["acme/../../users/me", "-x", ""]) {
    expect(await host.error("sentry", "projects", `--organization=${organization}`)).toMatchObject({
      code: "sentry_input_invalid",
    });
    expect(
      await host.error("sentry", "connect", `--organization=${organization}`, "--sentry-project", "007"),
    ).toMatchObject({ code: "sentry_input_invalid" });
  }
  const tooMany = Array.from({ length: 101 }, (_, index) => ["--sentry-project", String(index + 1)]).flat();
  for (const ids of [tooMany, ["--sentry-project", "web"]])
    expect(await host.error("sentry", "connect", "--organization", "acme", ...ids)).toMatchObject({
      code: "sentry_input_invalid",
    });
  expect(fake.calls).toEqual([]);
});

it("reports a failed lookup of an existing project as a failed request, not a missing project", async () => {
  const fake = fakeSentry({
    fail: ({ args }) => (args[1] === "projects/acme/007/" ? new SentryCliFailure("failed") : undefined),
  });
  const { host, rpc } = setup(fake);
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  await expect(
    rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: ["007"] }),
  ).rejects.toMatchObject({ message: "sentry_request_failed" });

  const offline = fakeSentry({ fail: ({ args }) => (args[0] === "api" ? new SentryCliFailure("failed") : undefined) });
  const second = setup(offline);
  await second.host.harness.behavior.setSettings({ webhookOrigin: origin });
  await expect(
    second.rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: ["007"] }),
  ).rejects.toMatchObject({ message: "sentry_request_failed" });
  expect(offline.posts()).toHaveLength(0);
});

it("reads every page of installations before deciding to create an integration", async () => {
  const fake = fakeSentry({ earlierPages: 2 });
  const { host, rpc } = setup(fake);
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const connect = (id: string) => rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: [id] });
  expect(await connect("007")).toMatchObject({ installationId: installation, created: true });
  expect(await connect("42")).toMatchObject({ created: false });
  expect(fake.posts()).toHaveLength(1);
  expect(fake.calls.filter(({ args }) => args.includes("--cursor")).map(({ args }) => args.at(-1))).toEqual(
    expect.arrayContaining(["100:1:0", "100:2:0"]),
  );
});

it("refuses to add projects to a disabled webhook and leaves it unchanged", async () => {
  const { host, fake, rpc } = setup();
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const first = await rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: ["007"] });
  const disabled = await rpc("webhooks.enable", { ...sentryConnectResult.parse(first).webhook, enabled: false });
  await expect(
    rpc("sentry.connect", { projectId: "proj_other", organization: "acme", sentryProjectIds: ["42"] }),
  ).rejects.toMatchObject({ message: "sentry_webhook_disabled" });
  const [hook] = await rpc("webhooks.list", {});
  expect(hook).toMatchObject({ enabled: false, generation: disabled.generation });
  expect(hook?.settings.scopes).toHaveLength(1);
  expect(fake.posts()).toHaveLength(1);
});

it("keeps a renamed project's name on reconnect and shortens a slug longer than a label", async () => {
  const long = "a".repeat(90);
  const fake = fakeSentry({ projects: [...defaultProjects, { id: "77", slug: long, name: "Long" }] });
  const { host, rpc } = setup(fake);
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const connect = () => rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: ["007", "77"] });
  await connect();
  const config = { installationId: installation, sentryProjectId: "007" };
  await rpc("resources.save", { projectId, type: "sentry.issue", label: "Prod API", config });
  await connect();
  const { items } = await rpc("resources.list", { projectId, type: "sentry.issue" });
  expect(items.map(({ label }) => label).sort()).toEqual(["Prod API", long.slice(0, 80)]);
});

it("saves the first gateway inline and refuses to redirect a configured gateway", async () => {
  const { rpc, fake } = setup();
  const input = { projectId, organization: "acme", sentryProjectIds: ["007"] };
  expect(await rpc("sentry.organizations", {})).toMatchObject({ gatewayOrigin: null });
  await expect(rpc("sentry.connect", { ...input, gatewayOrigin: "https://bad.test/path" })).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(fake.posts()).toHaveLength(0);
  await rpc("sentry.connect", { ...input, gatewayOrigin: origin + "/" });
  expect(await rpc("sentry.organizations", {})).toMatchObject({ gatewayOrigin: origin });
  expect(fake.posts()).toHaveLength(1);
  const other = setup();
  await other.host.harness.behavior.setSettings({ webhookOrigin: origin });
  await expect(other.rpc("sentry.connect", { ...input, gatewayOrigin: "https://other.test" })).rejects.toMatchObject({
    message: "webhook_origin_changed",
  });
  expect(other.fake.posts()).toHaveLength(0);
});

it.each([
  [401, "sentry_auth_required"],
  [403, "sentry_denied"],
  [404, "sentry_installations_unavailable"],
  [429, "sentry_rate_limited"],
  [503, "sentry_unavailable"],
  [504, "sentry_timeout"],
] as const)("reports HTTP %i before creating an integration", async (status, code) => {
  const { host, fake } = setup(
    fakeSentry({
      reply: ({ args }) =>
        args[1]?.endsWith("sentry-app-installations/") ? JSON.stringify({ status, body: secret }) : undefined,
    }),
  );
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const error = await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007");
  expect(error).toMatchObject({ code });
  expect(JSON.stringify(error)).not.toContain(secret);
  expect(fake.posts()).toHaveLength(0);
});

it.each([
  ["invalid JSON", "sentry_invalid_response"],
  [JSON.stringify({ status: 200, body: [{}] }), "sentry_list_incomplete"],
  [JSON.stringify({ status: 200, body: [], pagination: { nextCursor: "repeat" } }), "sentry_list_incomplete"],
])("stops on an unusable installation list %s", async (reply, code) => {
  const { host, fake } = setup(
    fakeSentry({
      reply: ({ args }) => (args[1]?.endsWith("sentry-app-installations/") ? reply : undefined),
    }),
  );
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  expect(await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007")).toMatchObject({
    code,
  });
  expect(fake.posts()).toHaveLength(0);
});

it("reports a rejected integration without attempting deletion", async () => {
  const { host, fake } = setup(
    fakeSentry({
      reply: ({ args }) => (args.includes("POST") ? JSON.stringify({ status: 400, body: secret }) : undefined),
    }),
  );
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  expect(await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007")).toMatchObject({
    code: "sentry_create_rejected",
  });
  expect(fake.calls.at(-1)?.args).toContain("POST");
});

it("warns when the integration could not be removed after failed setup", async () => {
  const { host, fake } = setup(
    fakeSentry({
      installs: false,
      reply: ({ args }) => (args.includes("DELETE") ? JSON.stringify({ status: 403, body: secret }) : undefined),
    }),
  );
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  expect(await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007")).toMatchObject({
    code: "sentry_cleanup_failed",
  });
  expect(fake.apps).toHaveLength(1);
});

it("distinguishes CLI timeout, rate limit and host errors", () => {
  expect(cliFailure(13, false).message).toBe("sentry_host");
  expect(cliFailure(31, false).message).toBe("sentry_timeout");
  expect(cliFailure(undefined, true).message).toBe("sentry_timeout");
  expect(cliFailure(32, false).message).toBe("sentry_rate_limited");
});

const interruptedId = "abcdef12-0000-4000-8000-000000000007";
function interruptedSetup(
  changes: { clientSecret?: null; isDisabled?: boolean; name?: string; events?: string[]; uuid?: string } = {},
  duplicate = false,
  loseRotation = false,
) {
  const app = {
    name: "BB Foundry abcdef12",
    slug: "bb-foundry-abcdef12-123abc",
    uuid: "a579ca3f-dd0b-42e9-9e72-f234bfee31aa",
    clientSecret: secret,
    status: "internal",
    isDisabled: false,
    events: ["issue"],
    scopes: ["event:read"],
    webhookUrl: origin + "/hooks/" + interruptedId,
  };
  const entry = { uuid: installation, status: "installed", app: { slug: app.slug, uuid: app.uuid } };
  return setup(
    fakeSentry({
      scopes: changes.clientSecret === null ? ["org:write"] : ["org:read"],
      reply: ({ args }) => {
        if (args[1]?.endsWith("/sentry-app-installations/"))
          return JSON.stringify({ status: 200, body: duplicate ? [entry, entry] : [entry] });
        if (args[1] === base + "sentry-apps/" + app.slug + "/rotate-secret/") {
          if (loseRotation) throw new SentryCliFailure("failed");
          return JSON.stringify({ status: 200, body: { clientSecret: secret } });
        }
        if (args[1] === base + "sentry-apps/" + app.slug + "/")
          return JSON.stringify({ status: 200, body: { ...app, ...changes } });
        return undefined;
      },
    }),
  );
}

it("resumes an installed integration after interrupted setup without creating or deleting an app", async () => {
  const { host, rpc, fake } = interruptedSetup();
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const input = { projectId, organization: "acme", sentryProjectIds: ["007"] };
  const result = await rpc("sentry.connect", input);
  expect(result).toMatchObject({ created: false, installationId: installation, webhook: { id: interruptedId } });
  expect(JSON.stringify(result)).not.toContain(secret);
  expect((await deliver(host, interruptedId, secret)).status).toBe(204);
  expect(await rpc("sentry.connect", input)).toEqual(result);
  expect(await rpc("webhooks.list", {})).toHaveLength(1);
  expect(fake.calls.some(({ args }) => args.includes("--method"))).toBe(false);
});

it.each([
  { isDisabled: true },
  { name: "Different integration" },
  { events: ["error"] },
  { uuid: installation },
  { duplicate: true },
])("refuses to adopt mismatched or ambiguous installations %j", async ({ duplicate, ...changes }) => {
  const { host, rpc, fake } = interruptedSetup(changes, duplicate);
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  await expect(
    rpc("sentry.connect", { projectId, organization: "acme", sentryProjectIds: ["007"] }),
  ).rejects.toMatchObject({ message: "sentry_recovery_conflict" });
  expect(fake.calls.some(({ args }) => args.includes("--method"))).toBe(false);
  expect(await rpc("webhooks.list", {})).toEqual([]);
});

it("requires explicit rotation for a hidden secret and rechecks the exact installation", async () => {
  const { host, rpc, fake } = interruptedSetup({ clientSecret: null });
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const input = { projectId, organization: "acme", sentryProjectIds: ["007"] };
  const rotate = { slug: "bb-foundry-abcdef12-123abc", id: interruptedId, installationId: installation };
  expect(await rpc("sentry.connect", input)).toEqual({ rotationRequired: rotate });
  expect(await host.error("sentry", "connect", "--organization", "acme", "--sentry-project", "007")).toMatchObject({
    code: "sentry_secret_hidden",
  });
  for (const changed of [{ slug: "other" }, { id: installation }, { installationId: interruptedId }])
    await expect(rpc("sentry.connect", { ...input, rotate: { ...rotate, ...changed } })).rejects.toMatchObject({
      message: "sentry_recovery_conflict",
    });
  expect(fake.calls.some(({ args }) => args.includes("--method"))).toBe(false);
  expect(await rpc("webhooks.list", {})).toEqual([]);
  const result = await rpc("sentry.connect", { ...input, rotate });
  expect(result).toMatchObject({ created: false, installationId: installation, webhook: { id: interruptedId } });
  expect(JSON.stringify(result)).not.toContain(secret);
  expect((await deliver(host, interruptedId, secret)).status).toBe(204);
  await expect(rpc("sentry.connect", { ...input, rotate })).rejects.toMatchObject({
    message: "sentry_recovery_conflict",
  });
  expect(fake.calls.filter(({ args }) => args.includes("--method")).map(({ args }) => args)).toEqual([
    ["api", base + "sentry-apps/" + rotate.slug + "/rotate-secret/", "--json", "--method", "POST"],
  ]);
});

it("does not retry rotation or remove the installed app when the response is lost", async () => {
  const { host, rpc, fake } = interruptedSetup({ clientSecret: null }, false, true);
  await host.harness.behavior.setSettings({ webhookOrigin: origin });
  const input = { projectId, organization: "acme", sentryProjectIds: ["007"] };
  const preview = await rpc("sentry.connect", input);
  if (!("rotationRequired" in preview)) throw new Error("Expected a rotation prompt");
  await expect(rpc("sentry.connect", { ...input, rotate: preview.rotationRequired })).rejects.toMatchObject({
    message: "sentry_rotation_unconfirmed",
  });
  expect(fake.calls.filter(({ args }) => args.includes("--method"))).toHaveLength(1);
  expect(await rpc("webhooks.list", {})).toEqual([]);
});
