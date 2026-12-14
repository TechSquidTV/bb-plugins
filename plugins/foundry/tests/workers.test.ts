import { registerProvider } from "./trace-fixture";
import type { PluginBbSdk } from "@get-bb/plugin-sdk";
import { makeHostResponse, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vite-plus/test";
import { createHash, randomUUID } from "node:crypto";
import { exportFactory, parseFactory } from "../src/factory/ofs";
import { portable, factoryContract, type Definition, type Invocation } from "../src/factory/contract";
import { projectId, projects } from "./fixtures";
import { startHost } from "./host";
import { provider } from "./provider";
import { connect, signHmac } from "./webhook-fixture";

const reviewer: Definition = {
  name: "reviewer",
  title: "Code Reviewer",
  role: "foreman",
  instructions: "Check correctness",
  harness: { type: "codex", model: "fixture", reasoningLevel: "medium" },
};
const saved = { projectId, definition: reviewer, expected: 0 };
const target = { projectId, name: reviewer.name, revision: 1 };
const request = (): Invocation => ({
  ...target,
  permissionMode: "auto",
  requestId: randomUUID(),
  request: "Review this",
  confirm: true,
  origin: { kind: "manual" },
});
function setup(modes: Invocation["permissionMode"][] = ["auto"], ceiling: Invocation["permissionMode"] = "auto") {
  const host = startHost();
  withMachine(host.harness);
  host.harness.sdk.stub("providers.list", async () => [provider("codex", "Codex")]);
  host.harness.sdk.stub("hosts.list", async () => [
    makeHostResponse({ id: "machine", name: "Studio", status: "connected", maxPermissionMode: "full" }),
  ]);
  host.harness.sdk.stub("providers.models", async () => ({
    modelLoadError: null,
    selectedOnlyModels: [],
    providers: [
      {
        ...provider("codex", "Codex"),
        capabilities: { ...provider("codex", "Codex").capabilities, permissionModes: modes },
      },
    ],
    permissionCeiling: ceiling,
    models: [
      {
        id: "fixture",
        model: "fixture",
        description: "Test model",
        isDefault: true,
        displayName: "Test model",
        reasoningDiscovery: "known",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "Medium" }],
      },
    ],
  }));
  host.harness.sdk.stub("threads.spawn", async () =>
    makeThreadResponse({ id: "thr_result", providerId: "codex", projectId }),
  );
  return host;
}
it("round trips supported OFS, resolves omitted settings and clears explicit null reasoning", () => {
  const files = exportFactory([reviewer]);
  expect(parseFactory(files).workers).toEqual([reviewer]);
  files["factory.yaml"] += "    reasoningLevel: high\n";
  files["workers/reviewer/worker.md"] = "---\r\nworkerRole: foreman\r\n---\r\nReview";
  expect(parseFactory(files).workers[0]?.harness.reasoningLevel).toBe("high");
  files["workers/reviewer/worker.md"] =
    "---\nworkerRole: foreman\nharness: {type: null, model: null, reasoningLevel: null}\n---\nReview";
  expect(parseFactory(files).workers[0]?.harness).toEqual({ ...reviewer.harness, reasoningLevel: null });
});
it.each([
  "workerRole: FOREMAN",
  "workerRole: custom",
  "workerRole: foreman\nworkerRole: foreman",
  "workerRole: foreman\nnetworkPolicy: {}",
  "workerRole: foreman\nrunner: linux",
  "workerRole: foreman\nmodel: foo\nharness: {type: codex}",
])("rejects invalid or unsupported configuration %s", (meta) => {
  expect(() =>
    parseFactory({ ...exportFactory([reviewer]), "workers/reviewer/worker.md": "---\n" + meta + "\n---\nReview" }),
  ).toThrow("unsupported_factory");
});
it("requires one foreman, rejects escaping paths and refuses new imports over edits", async () => {
  const host = setup();
  const files = exportFactory([reviewer]);
  for (const path of ["workers/another/worker.md", "workers/../worker.md", "skills/custom/SKILL.md"])
    expect(() => parseFactory({ ...files, [path]: "---\nworkerRole: foreman\n---\nReview" })).toThrow();
  const { token } = await host.manage("factory.import", { projectId, files });
  expect((await host.manage("workers.list", { projectId })).workers).toEqual([]);
  await host.manage("factory.import", { projectId, files, approval: token });
  await expect(host.manage("factory.import", { projectId, files, approval: token })).rejects.toThrow();
  expect(await host.manage("factory.export", { projectId })).toEqual(files);
});
it("scopes mention tokens to project and revision and never dispatches from resolve", async () => {
  const { harness, manage } = setup();
  await manage("workers.save", saved);
  const picker = harness.inspection.registrations.mentionProviders[0];
  if (!picker) throw new Error();
  const context = {
    projectId,
    threadId: "thr_parent",
    trigger: "@" as const,
    query: "review",
    experimental_signal: new AbortController().signal,
  };
  const [item] = await picker.search(context);
  if (!item) throw new Error();
  expect(await picker.search({ ...context, projectId: "proj_other" })).toEqual([]);
  expect(JSON.stringify(await picker.resolve(item.id))).not.toContain(reviewer.instructions);
  await expect(manage("workers.lookup", { projectId: "proj_other", token: item.id })).rejects.toThrow();
  await manage("workers.save", { ...saved, expected: 1 });
  expect(() => picker.resolve(item.id)).toThrow();
  await expect(manage("workers.run", request())).rejects.toThrow();
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
});
it("reserves once, records acceptance separately from idle, and survives reload", async () => {
  const host = setup();
  await host.manage("workers.save", saved);
  const input = request();
  const run = await host.manage("workers.run", input);
  expect(run.state).toBe("accepted");
  expect(await host.manage("workers.run", input)).toEqual(run);
  expect(host.harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(1);
  await host.harness.behavior.emitThreadEvent("thread.idle", {
    thread: makeThreadResponse({ projectId, id: "thr_result" }),
    lastAssistantText: "PRIVATE",
  });
  await host.reload();
  const directory = await host.manage("workers.list", { projectId });
  expect(directory.runs).toMatchObject([{ ...run, state: "idle" }]);
  expect(directory.latest).toEqual([{ name: run.name, started: run.started, state: "idle" }]);
});
it("prevents silent model changes, unconfirmed and cross-project runs", async () => {
  const host = setup();
  await host.manage("workers.save", {
    ...saved,
    definition: { ...reviewer, harness: { ...reviewer.harness, model: "other" } },
  });
  await expect(host.manage("workers.run", request())).rejects.toThrow();
  await expect(host.manage("workers.run", { ...request(), projectId: "proj_other" })).rejects.toThrow();
  await expect(host.harness.behavior.callRpc("workers.run", { ...request(), confirm: false })).rejects.toThrow();
  expect(host.harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
});
it("does not replay an ambiguous spawn", async () => {
  const host = setup();
  await host.manage("workers.save", saved);
  host.harness.sdk.stub("threads.spawn", async () => {
    throw new Error("timeout");
  });
  const input = request();
  for (let i = 0; i < 2; i++) expect((await host.manage("workers.run", input)).state).toBe("unknown");
  expect(host.harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(1);
});
it("reviews one projected PR firing, pins the worker and never dispatches from ingress", async () => {
  const host = setup();
  const { manage, harness } = host;
  await manage("library.save", { definition: portable(reviewer), expected: 0 });
  await manage("library.pin", { ...target, expected: 0, linked: false });
  const config = { repositoryId: "91", action: "opened" };
  const secret = "github-test-secret";
  const webhookId = await connect(
    host,
    { type: "github.pull_request", projectId, config: { repositoryId: "91" } },
    secret,
  );
  const t = await manage("manage.create", { name: "pr", projectId, webhookId, config, type: "github.pull_request" });
  const link = { ...target, triggerId: t.id, triggerRevision: 1, brief: "Review PR" };
  await manage("workers.bind", link);
  expect((await manage("factory.export", { projectId }))["automations/pr/automation.md"]).toContain(
    "pull_request_opened",
  );
  await manage("manage.activation", { projectId, triggerId: t.id, revision: 1, enabled: true });
  await expect(manage("workers.bind", link)).rejects.toThrow();
  await expect(manage("workers.unbind", link)).rejects.toThrow();
  async function send(number: number) {
    const body = Buffer.from(
      JSON.stringify({
        action: "opened",
        repository: { id: 91 },
        pull_request: { id: number, number, user: { id: 2 }, title: "PRIVATE" },
      }),
    );
    await harness.behavior.fetchHttp("POST", "/webhook", {
      body,
      headers: {
        "x-foundry-webhook": webhookId,
        "content-type": "application/json",
        "x-github-event": "pull_request",
        "x-hub-signature-256": "sha256=" + signHmac(secret, body),
      },
    });
  }
  await send(7);
  await send(7);
  const { pending } = await manage("workers.list", { projectId });
  expect(pending).toHaveLength(1);
  expect(await manage("workers.approvals", {})).toBe(1);
  expect(JSON.stringify(pending)).not.toContain("PRIVATE");
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
  const job = pending[0];
  if (!job) throw new Error();
  const origin = { kind: "automation" as const, triggerId: t.id, eventId: job.eventId };
  expect((await manage("workers.run", { ...request(), origin })).state).toBe("accepted");
  await expect(manage("workers.run", { ...request(), origin })).rejects.toThrow();
  expect(await manage("workers.approvals", {})).toBe(0);
  await send(8);
  expect((await manage("workers.list", { projectId })).pending).toHaveLength(1);
  for (let n = 10; n < 110; n++) await send(n);
  const first = await manage("workers.list", { projectId });
  expect(first.pending).toHaveLength(100);
  const second = await manage("workers.list", { projectId, before: first.nextPending });
  expect(second.pending).toHaveLength(1);
  const older = second.pending[0];
  if (!older) throw new Error();
  harness.sdk.stub("threads.spawn", async () =>
    makeThreadResponse({ projectId, id: "thr_older", providerId: "codex" }),
  );
  await manage("workers.run", { ...request(), origin: { ...origin, eventId: older.eventId } });
  expect(await manage("workers.approvals", {})).toBe(100);
  await manage("library.save", { definition: { ...portable(reviewer), instructions: "Updated review" }, expected: 1 });
  expect(await manage("workers.approvals", {})).toBe(100);
  await manage("library.pin", { ...target, revision: 2, expected: 1, linked: false });
  expect((await manage("workers.list", { projectId })).pending).toEqual([]);
});

it("validates an automation target and imports a UTC schedule as a disabled draft", async () => {
  const host = setup();
  const path = "automations/check/automation.md";
  const files = exportFactory([reviewer]);
  const schedule =
    "---\ntriggers:\n  - provider: schedule\n    event: cron_fired\n    schedule: {cron: '0 9 * * *'}\n---\nCheck changes";
  expect(() =>
    parseFactory({ ...files, [path]: schedule.replace("triggers:", "worker: missing\ntriggers:") }),
  ).toThrow();
  const tree = { ...files, [path]: schedule };
  const plan = await host.manage("factory.import", { projectId, files: tree });
  const preview = await host.cli("factory", "import", "--files", JSON.stringify(tree));
  expect(preview.stdout).toContain("Check changes");
  expect(preview.stdout).toContain(plan.token);
  expect(plan.automations).toMatchObject([
    {
      name: "check",
      brief: "Check changes",
      worker: "reviewer",
      trigger: { type: "cron.tick", config: { timeZone: "UTC" } },
      enabled: false,
      requiresWebhook: false,
    },
  ]);
  await expect(host.manage("factory.import", { projectId, files, approval: plan.token })).rejects.toThrow();
  await host.manage("factory.import", { projectId, files: tree, approval: plan.token });
  const [link] = (await host.manage("workers.list", { projectId })).bindings;
  if (!link) throw new Error();
  expect(link.name).toBe("reviewer");
  await expect(host.manage("workers.unbind", { ...link, brief: "Changed" })).rejects.toThrow();
  await host.manage("workers.unbind", link);
  expect((await host.manage("workers.list", { projectId })).bindings).toEqual([]);
  expect(await host.manage("manage.detail", { projectId, triggerId: link.triggerId })).toMatchObject({
    trigger: { enabled: false, config: { timeZone: "UTC" } },
  });
});
it("rejects changed diff evidence before dispatch", async () => {
  const host = setup();
  await host.manage("workers.save", saved);
  const threadId = "thr_parent";
  const environmentId = "env_demo";
  host.harness.sdk.stub("threads.get", async () => makeThreadResponse({ projectId, id: threadId, environmentId }));
  let patch = "+before";
  const callRpc: PluginBbSdk["plugins"]["callRpc"] = async ({ outputSchema }) =>
    outputSchema.parse({ outcome: "available", diff: { diff: patch, shortstat: "1 change", truncated: false } });
  host.harness.sdk.stub("plugins.callRpc", callRpc);
  const { digest } = await host.manage("workers.diff", { projectId, threadId });
  patch = "+after";
  await expect(
    host.manage("workers.run", { ...request(), origin: { kind: "conversation", threadId, environmentId, digest } }),
  ).rejects.toThrow();
  expect(host.harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
});

function linkedFiles(harness: ReturnType<typeof setup>["harness"], tree: ReturnType<typeof exportFactory>) {
  harness.sdk.stub("files.list", async () => ({
    truncated: false,
    files: Object.keys(tree).map((path) => ({ path, name: path })),
  }));
  harness.sdk.stub("files.read", async ({ path }: Parameters<PluginBbSdk["files"]["read"]>[0]) => {
    const content = tree[path.slice("/repo/.foundry/".length)];
    if (!content) throw new Error(path);
    return { path, content, contentEncoding: "utf8", sha256: "0".repeat(64), sizeBytes: Buffer.byteLength(content) };
  });
}

const specialist: Definition = {
  ...reviewer,
  name: "tests",
  title: "Tests",
  description: "Tests all changes",
  icon: "Rocket",
  color: "teal",
  role: "verify",
  harness: { ...reviewer.harness, model: "test-model" },
};
const primary = {
  projectId,
  current: { name: reviewer.name, revision: 1 },
  next: { name: specialist.name, revision: 1 },
  linked: false,
};

it("changes both primary revisions together and restores imported specialization and appearance", async () => {
  const { manage } = setup();
  const files = exportFactory([specialist, reviewer]);
  const { token } = await manage("factory.import", { projectId, files });
  await manage("factory.import", { projectId, files, approval: token });
  await expect(manage("factory.primary", { ...primary, linked: true })).rejects.toThrow();
  await expect(manage("factory.primary", { ...primary, next: { ...primary.next, revision: 2 } })).rejects.toThrow();
  await expect(manage("factory.primary", { ...primary, next: primary.current })).rejects.toThrow();
  expect(await manage("factory.export", { projectId })).toEqual(files);
  await manage("factory.primary", primary);
  await expect(manage("factory.primary", primary)).rejects.toThrow();
  const swapped = await manage("factory.export", { projectId });
  expect(swapped["factory.yaml"]).toContain("test-model");
  expect(parseFactory(swapped).workers).toEqual([
    { ...reviewer, role: "custom" },
    { ...specialist, role: "foreman", previousRole: "verify" },
  ]);
  await manage("factory.primary", {
    projectId,
    linked: false,
    current: { name: specialist.name, revision: 2 },
    next: { name: reviewer.name, revision: 2 },
  });
  expect(await manage("factory.export", { projectId })).toEqual(files);
  const history = await manage("workers.history", { projectId, name: specialist.name });
  expect(history.map((w) => w.role)).toEqual(["verify", "foreman", "verify"]);
});

it("protects linked primary writes and recovers the first file after a rejected second write", async () => {
  const { manage, harness } = setup();
  const tree = exportFactory([reviewer, specialist]);
  linkedFiles(harness, tree);
  let fail = true;
  harness.sdk.stub(
    "files.write",
    async ({ path, content, expectedSha256 }: Parameters<PluginBbSdk["files"]["write"]>[0]) => {
      const key = path.slice("/repo/.foundry/".length);
      const old = tree[key];
      if (!old || createHash("sha256").update(old).digest("hex") !== expectedSha256) throw new Error("stale file");
      if (fail && key === "workers/tests/worker.md") throw new Error("write refused");
      tree[key] = content;
    },
  );
  const preview = () => manage("factory.sync", { projectId });
  await manage("factory.sync", { projectId, approval: (await preview()).token });
  const change = () => manage("factory.primary", { ...primary, linked: true });
  await expect(change()).rejects.toThrow();
  expect(harness.inspection.sdk.callsTo("files.write")).toHaveLength(3);
  expect(tree).toEqual(exportFactory([reviewer, specialist]));
  expect((await preview()).changes).toEqual([]);
  fail = false;
  await change();
  expect(parseFactory(tree).workers.find((w) => w.role === "foreman")?.name).toBe("tests");
  expect((await preview()).changes).toEqual([]);
  Object.assign(tree, exportFactory([reviewer, specialist]));
  const external = await preview();
  expect(external.changes).toHaveLength(2);
  await manage("factory.sync", { projectId, approval: external.token });
  expect((await preview()).changes).toEqual([]);
});

it("blocks runs and stale approvals after a linked worker changes on disk", async () => {
  const { manage, harness } = setup();
  const tree = exportFactory([reviewer]);
  linkedFiles(harness, tree);
  const preview = () => manage("factory.sync", { projectId });
  const approve = (approval: string) => manage("factory.sync", { projectId, approval });
  await approve((await preview()).token);
  await expect(
    manage("workers.save", { ...saved, expected: 1, definition: { ...reviewer, instructions: "文".repeat(23000) } }),
  ).rejects.toThrow();
  expect(harness.inspection.sdk.callsTo("files.write")).toHaveLength(0);
  expect((await preview()).changes).toEqual([]);
  const execution = { machine: { type: "existing", hostId: "machine" }, workspace: { type: "checkout" } } as const;
  await manage("workers.save", { ...saved, definition: { ...reviewer, execution }, expected: 1 });
  expect(harness.inspection.sdk.callsTo("files.write")).toHaveLength(0);
  const before = await preview();
  expect(before.targets["factory.yaml"]).toEqual({ hostId: "machine", path: "/repo/.foundry/factory.yaml" });
  expect(before.changes).toHaveLength(0);
  tree["workers/reviewer/worker.md"] += "\nCheck performance too.";
  await expect(approve(before.token)).rejects.toThrow();
  await expect(manage("workers.run", { ...request(), revision: 2 })).rejects.toThrow();
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
  const after = await preview();
  expect(after.changes).toHaveLength(1);
  await approve(after.token);
  await expect(manage("workers.run", request())).rejects.toThrow();
  expect((await manage("workers.list", { projectId })).workers[0]?.execution).toEqual(execution);
  expect((await manage("workers.run", { ...request(), revision: 3 })).state).toBe("accepted");
});

it("preserves command and mention metadata across OFS, dispatch and thread attribution", async () => {
  const host = setup(["auto", "accept-edits", "full"]);
  const definition: Definition = {
    ...reviewer,
    instructions: "/check @project:proj_demo",
    mentions: [
      {
        start: 0,
        end: 6,
        resource: {
          kind: "command",
          name: "check",
          label: "check",
          trigger: "/",
          source: "command",
          origin: "project",
          argumentHint: null,
        },
      },
      { start: 7, end: 25, resource: { kind: "project", label: "Demo", projectId } },
    ],
  };
  expect(parseFactory(exportFactory([definition])).workers).toEqual([definition]);
  await host.manage("workers.save", { ...saved, definition });
  await expect(host.manage("workers.run", { ...request(), permissionMode: "full" })).rejects.toThrow();
  const input = { ...request(), permissionMode: "accept-edits" as const };
  const run = await host.manage("workers.run", input);
  expect(run.permissionMode).toBe("accept-edits");
  expect(host.harness.inspection.sdk.callsTo("threads.spawn")).toMatchObject([
    [
      {
        permissionMode: "accept-edits",
        input: [{ type: "text", mentions: definition.mentions }],
      },
    ],
  ]);
  await expect(host.manage("workers.run", { ...input, permissionMode: "auto" })).rejects.toThrow();
  const threadId = "thr_result";
  expect(await host.manage("workers.provenance", { projectId, threadId })).toEqual(run);
  expect(await host.manage("workers.provenance", { projectId: "proj_other", threadId })).toBeNull();
});
it("rejects a permission the provider does not support and a mode above the machine limit", async () => {
  const host = setup(["auto", "full"], "accept-edits");
  await host.manage("workers.save", saved);
  for (const permissionMode of ["auto", "accept-edits", "full"] as const)
    await expect(host.manage("workers.run", { ...request(), permissionMode })).rejects.toThrow();
  expect(host.harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
});

function withMachine(harness: ReturnType<typeof startHost>["harness"], path = "/repo") {
  const [project] = projects;
  if (!project) throw new Error();

  harness.sdk.stub("projects.get", async () => ({
    ...project,
    sources: [
      {
        projectId,
        hostId: "machine",
        id: "source",
        type: "local_path",
        path,
        isDefault: true,
        createdAt: 0,
        updatedAt: 0,
      },
    ],
  }));

  harness.sdk.stub(
    "environments.get",
    async ({ environmentId }: Parameters<PluginBbSdk["environments"]["get"]>[0]) =>
      ({
        id: environmentId,
        projectId,
        hostId: "machine",
        branchName: "worker/1",
        name: "Isolated",
        path: "/repo-1",
        status: "ready",
        statusMessage: null,
        createdAt: 0,
        updatedAt: 0,
        baseBranch: "main",
        defaultBranch: "main",
        mergeBaseBranch: null,
        environmentProviderId: "git-worktree",
        environmentProviderInstanceKey: null,
        environmentProviderSelection: null,
        additionalPaths: [],
        heldBy: null,
        hostLifecycle: "active",
        isGitRepo: true,
        isWorktree: true,
        lifecycle: { phase: "active", retireAt: null, teardown: null },
        managed: true,
        workspaceProvisionType: "managed-worktree",
      }) satisfies Awaited<ReturnType<PluginBbSdk["environments"]["get"]>>,
  );
}

it("checks the target machine before dispatch and records the resulting worktree", async () => {
  const { manage, harness } = setup();
  const execution = {
    machine: { type: "existing", hostId: "machine" },
    workspace: { type: "worktree", baseBranch: "main" },
  } as const;
  await manage("workers.save", { ...saved, definition: { ...reviewer, execution } });
  expect(await manage("factory.export", { projectId })).toEqual(exportFactory([reviewer]));
  const input = request();
  const preview = await manage("workers.destination", { ...target, origin: input.origin });
  expect(preview).toMatchObject({ machine: "Studio", workspace: "New worktree", branch: "main" });
  await expect(manage("workers.run", { ...input, destinationToken: "0".repeat(64) })).rejects.toThrow();
  harness.sdk.stub("threads.spawn", async () =>
    makeThreadResponse({ projectId, id: "thr_work", providerId: "codex", environmentId: "env_demo" }),
  );
  const exporter = registerProvider();
  const receipt = await manage("workers.run", { ...input, destinationToken: preview.token });
  expect(receipt.requestedDestination).toMatchObject({ workspace: "New worktree", branch: "main" });
  const spans = exporter.getFinishedSpans();
  expect(spans.map((s) => s.name)).toEqual(["dispatch worker", "provision environment"]);
  expect(JSON.stringify(spans.map((s) => s.attributes))).not.toContain(input.request);
  expect(receipt.destination).toMatchObject({
    machine: "Studio",
    hostId: "machine",
    environmentId: "env_demo",
    branch: "worker/1",
  });
  expect(harness.inspection.sdk.callsTo("providers.models")).toMatchObject([[{ hostId: "machine", projectId }]]);
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toMatchObject([
    [
      {
        environment: {
          type: "host",
          hostId: "machine",
          workspace: { type: "managed-worktree", baseBranch: { kind: "named", name: "main" } },
        },
      },
    ],
  ]);
  harness.sdk.stub("hosts.list", async () => [makeHostResponse({ id: "machine", status: "disconnected" })]);
  await expect(manage("workers.run", request())).rejects.toThrow();
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(1);
});

it("reuses a ready conversation environment only when requested for a pinned worker", async () => {
  const { manage, harness } = setup();
  await manage("workers.save", {
    ...saved,
    definition: { ...reviewer, execution: { machine: { type: "default" }, workspace: { type: "worktree" } } },
  });
  const threadId = "thr_parent",
    environmentId = "env_demo";
  harness.sdk.stub("threads.get", async () => makeThreadResponse({ projectId, id: threadId, environmentId }));
  const origin = { kind: "conversation", threadId, environmentId } as const;
  expect((await manage("workers.destination", { ...target, origin })).workspace).toBe("New worktree");
  harness.sdk.stub("threads.spawn", async () =>
    makeThreadResponse({ id: "thr_confirmed", providerId: "codex", projectId, environmentId }),
  );
  const confirmed = await manage("workers.run", { ...request(), origin: { ...origin, reuse: true } });
  expect(confirmed.destination).toEqual(confirmed.requestedDestination);
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toMatchObject([
    [{ parentThreadId: threadId, environment: { type: "reuse", environmentId } }],
  ]);
  expect(harness.inspection.sdk.callsTo("providers.models")).toMatchObject([[{ environmentId }]]);
});

it("requires separate consent before thread-owned provisioning and validates provider inputs", async () => {
  const { manage, harness } = setup();
  harness.sdk.stub("hosts.experimental_listProviders", async () => [
    {
      id: "cloud",
      displayName: "Cloud",
      description: "",
      pluginId: "fixture",
      icon: "Box",
      logoUrl: null,
      supportsSuspend: false,
      inputs: { type: "object", required: ["size"] },
      acceptsEmptyInputs: false,
    },
  ]);
  harness.sdk.stub("environments.listProviders", async () => [
    {
      id: "sandbox",
      displayName: "Sandbox",
      description: "",
      pluginId: "fixture",
      icon: null,
      logoUrl: null,
      inputs: null,
      acceptsEmptyInputs: true,
      availability: null,
      machineAvailability: {},
      machineProviderId: "cloud",
      requires: { gitCheckout: false, gitRemote: false, projectCheckout: false, projectless: false },
    },
  ]);
  const definition = (inputs: string): Definition => ({
    ...reviewer,
    execution: {
      machine: { type: "new", machineProviderId: "cloud", inputs },
      workspace: { type: "provider", environmentProviderId: "sandbox" },
    },
  });
  await expect(manage("workers.save", { ...saved, definition: definition("{}") })).rejects.toThrow();
  expect((await manage("workers.list", { projectId })).workers).toEqual([]);
  await manage("workers.save", { ...saved, definition: definition('{"size":"small"}') });
  const input = request();
  await expect(manage("workers.run", input)).rejects.toThrow();
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
  await manage("workers.run", { ...input, provision: true });
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toMatchObject([
    [
      {
        environment: {
          type: "provider",
          environmentProviderId: "sandbox",
          machine: { type: "new", machineProviderId: "cloud", inputs: { size: "small" } },
        },
      },
    ],
  ]);
});

it("pins the reviewed default checkout and refuses a changed source", async () => {
  const { manage, harness } = setup();
  await manage("workers.save", saved);
  const input = request();
  const { token } = await manage("workers.destination", { ...target, origin: input.origin });
  withMachine(harness, "/different");
  await expect(manage("workers.run", { ...input, destinationToken: token })).rejects.toThrow();
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
  withMachine(harness);
  await manage("workers.run", { ...input, destinationToken: token });
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toMatchObject([
    [{ environment: { type: "host", hostId: "machine", workspace: { type: "unmanaged", path: "/repo" } } }],
  ]);
});

it("keeps BB server placement independent of default checkout availability", async () => {
  const { manage, harness } = setup();
  harness.sdk.stub("providers.list", async () => [{ ...provider("codex", "Codex"), placement: "server" }]);
  harness.sdk.stub("hosts.list", async () => []);
  await manage("workers.save", saved);
  const run = await manage("workers.run", request());
  expect(run.destination.machine).toBe("BB server");
  expect(run.destination.pending).toBeUndefined();
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toMatchObject([
    [{ environment: { type: "project-default" } }],
  ]);
});

it("resolves pending environments on lifecycle events without overwriting the settled state", async () => {
  const { manage, harness } = setup();
  const thread = makeThreadResponse({ id: "thr_result", projectId, providerId: "codex", environmentId: "env_demo" });
  harness.sdk.stub("threads.spawn", async () => thread);
  harness.sdk.stub("environments.get", async () => {
    throw new Error("provisioning");
  });
  await manage("workers.save", saved);
  const input = request();
  const run = await manage("workers.run", input);
  expect(run.destination.pending).toBe(true);
  withMachine(harness);
  await harness.behavior.emitThreadEvent("thread.idle", { thread, lastAssistantText: null });
  expect(harness.inspection.sdk.callsTo("environments.get")).toHaveLength(2);
  const result = await manage("workers.run", input);
  expect(result).toMatchObject({
    state: "idle",
    destination: { workspace: "Isolated", branch: "worker/1", environmentId: "env_demo" },
  });
  expect(result.destination.pending).toBeUndefined();
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(1);
});

it("recovers a late environment ID after reload and stops querying once confirmed", async () => {
  const host = setup();
  await host.manage("workers.save", saved);
  const run = await host.manage("workers.run", request());
  expect(run.destination.pending).toBe(true);
  await host.reload();
  withMachine(host.harness);
  host.harness.sdk.stub("hosts.list", async () => []);
  const threadId = "thr_result";
  host.harness.sdk.stub("threads.get", async () =>
    makeThreadResponse({ id: threadId, projectId, environmentId: "env_demo" }),
  );
  const [updated] = (await host.manage("workers.list", { projectId })).runs;
  expect(updated?.destination).toMatchObject({ environmentId: "env_demo", workspace: "Isolated" });
  expect(await host.manage("workers.provenance", { projectId, threadId })).toEqual(updated);
  expect(host.harness.inspection.sdk.callsTo("environments.get")).toHaveLength(1);
});

it("checks required workspace inputs before saving a revision and again at dispatch", async () => {
  const { manage, harness } = setup();
  let required = "region";
  harness.sdk.stub("environments.listProviders", async () => [
    {
      id: "remote",
      displayName: "Remote",
      description: null,
      pluginId: "fixture",
      icon: null,
      logoUrl: null,
      inputs: { type: "object", required: [required] },
      acceptsEmptyInputs: false,
      availability: null,
      machineAvailability: {},
      machineProviderId: null,
      requires: { gitCheckout: false, gitRemote: false, projectCheckout: false, projectless: false },
    },
  ]);
  const save = (inputs?: string) =>
    manage("workers.save", {
      ...saved,
      definition: {
        ...reviewer,
        execution: {
          machine: { type: "default" },
          workspace: { type: "provider", environmentProviderId: "remote", inputs },
        },
      },
    });
  await expect(save()).rejects.toThrow();
  await expect(save("{}")).rejects.toThrow();
  expect((await save('{"region":"local"}')).revision).toBe(1);
  required = "zone";
  await expect(manage("workers.run", request())).rejects.toThrow();
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
});

it("rejects request ID reuse with changed instructions, origin or destination", async () => {
  const { manage, harness } = setup();
  await manage("workers.save", saved);
  const input = request();
  const receipt = await manage("workers.run", input);
  expect(JSON.stringify(receipt)).not.toContain(input.request);
  for (const change of [
    { request: "Other" },
    { destinationToken: "0".repeat(64) },
    { origin: { kind: "conversation" as const, threadId: "thr_other", environmentId: null } },
  ])
    await expect(manage("workers.run", { ...input, ...change })).rejects.toThrow();
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(1);
});
it("preserves accepted runs during reload and records later settlement", async () => {
  const host = setup();
  await host.manage("workers.save", saved);
  const input = request();
  await host.manage("workers.run", input);
  await host.reload();
  const thread = makeThreadResponse({ id: "thr_result", projectId, status: "active" });
  host.harness.sdk.stub("threads.get", async () => thread);
  expect((await host.manage("workers.run", input)).state).toBe("accepted");
  await host.harness.behavior.emitThreadEvent("thread.idle", { thread, lastAssistantText: null });
  expect((await host.manage("workers.run", input)).state).toBe("idle");
});

it("flags a different reused environment and preserves both IDs without replay", async () => {
  const { manage, harness } = setup();
  await manage("workers.save", saved);
  const threadId = "thr_parent",
    environmentId = "env_demo";
  harness.sdk.stub("threads.get", async () => makeThreadResponse({ id: threadId, projectId, environmentId }));
  harness.sdk.stub("threads.spawn", async () =>
    makeThreadResponse({ id: "thr_result", projectId, providerId: "codex", environmentId: "env_other" }),
  );
  const input = { ...request(), origin: { kind: "conversation" as const, threadId, environmentId, reuse: true } };
  const run = await manage("workers.run", input);
  expect(run.requestedDestination?.environmentId).toBe(environmentId);
  expect(run.destination).toMatchObject({ issue: "mismatch", environmentId: "env_other", hostId: "machine" });
  expect(await manage("workers.run", input)).toEqual(run);
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(1);
});

it("does not present an omitted reuse ID as confirmed and checks the later ID", async () => {
  const { manage, harness } = setup();
  await manage("workers.save", saved);
  const threadId = "thr_parent",
    environmentId = "env_demo";
  harness.sdk.stub("threads.get", async ({ threadId: id }: Parameters<PluginBbSdk["threads"]["get"]>[0]) =>
    makeThreadResponse({ id, projectId, environmentId: id === threadId ? environmentId : null }),
  );
  const input = { ...request(), origin: { kind: "conversation" as const, threadId, environmentId, reuse: true } };
  const run = await manage("workers.run", input);
  expect(run.destination).toMatchObject({ pending: true, environmentId: null });
  await harness.behavior.emitThreadEvent("thread.active", {
    thread: makeThreadResponse({ id: "thr_result", projectId, environmentId: "env_other" }),
  });
  expect((await manage("workers.run", input)).destination).toMatchObject({
    issue: "mismatch",
    environmentId: "env_other",
  });
});

it("stops looking up failed launches without environments, even after reload", async () => {
  const host = setup();
  await host.manage("workers.save", saved);
  host.harness.sdk.stub("threads.spawn", async () =>
    makeThreadResponse({ id: "thr_failed", projectId, providerId: "codex", status: "error", environmentId: null }),
  );
  const input = request();
  const run = await host.manage("workers.run", input);
  expect(run.state).toBe("failed");
  expect(run.destination.issue).toBe("unconfirmed");
  expect(run.destination.pending).toBeUndefined();
  await host.reload();
  for (let i = 0; i < 3; i++) expect((await host.manage("workers.list", { projectId })).runs[0]).toEqual(run);
  expect(host.harness.inspection.sdk.callsTo("threads.get")).toHaveLength(0);
  expect(host.harness.inspection.sdk.callsTo("environments.get")).toHaveLength(0);
});

it("records a failure BB reports before the dispatch has saved the thread ID", async () => {
  const { manage, harness } = setup();
  await manage("workers.save", saved);
  const thread = makeThreadResponse({ id: "thr_result", providerId: "codex", projectId });
  harness.sdk.stub("threads.spawn", async () => {
    await harness.behavior.emitThreadEvent("thread.failed", { thread: { ...thread, status: "error" }, error: null });
    return thread;
  });
  const input = request();
  const run = await manage("workers.run", input);
  expect(run.state).toBe("failed");
  expect(run.finished).toEqual(expect.any(Number));
  expect((await manage("workers.list", { projectId })).runs).toMatchObject([
    { requestId: input.requestId, state: "failed" },
  ]);
});

it("settles a pending destination when BB reports a later failure without an environment", async () => {
  const { manage, harness } = setup();
  await manage("workers.save", saved);
  const input = request();
  expect((await manage("workers.run", input)).destination.pending).toBe(true);
  await harness.behavior.emitThreadEvent("thread.failed", {
    thread: makeThreadResponse({ id: "thr_result", projectId, status: "error", environmentId: null }),
    error: null,
  });
  const run = await manage("workers.run", input);
  expect(run).toMatchObject({ state: "failed", destination: { issue: "unconfirmed" } });
  expect(run.destination.pending).toBeUndefined();
});

it("round-trips 100 automations and refuses 101 before creating any files", async () => {
  const host = setup();
  await host.manage("workers.save", saved);
  for (let i = 1; i <= 101; i++) {
    const t = await host.manage("manage.create", {
      name: "cron-" + i,
      projectId,
      config: { cron: "0 9 * * *", timeZone: "UTC" },
      type: "cron.tick",
    });
    await host.manage("workers.bind", { ...target, triggerId: t.id, triggerRevision: 1, brief: "review" });
    if (i === 100)
      expect(parseFactory(await host.manage("factory.export", { projectId })).automations).toHaveLength(100);
  }
  await expect(host.manage("factory.export", { projectId })).rejects.toThrow("factory_automation_limit");
  expect((await host.error("factory", "export", "--write")).code).toBe("factory_automation_limit");
  expect(host.harness.inspection.sdk.callsTo("files.mkdir")).toHaveLength(0);
  expect(host.harness.inspection.sdk.callsTo("files.write")).toHaveLength(0);
});

it("shares immutable library revisions while keeping project roles, runs and exports independent", async () => {
  const { manage } = startHost();
  const definition = {
    name: reviewer.name,
    title: reviewer.title,
    instructions: reviewer.instructions,
    harness: reviewer.harness,
  };
  const first = await manage("library.save", { definition, expected: 0 });
  expect(first).toEqual({ ...definition, revision: 1 });
  expect(await manage("library.list", {})).toEqual([first]);
  await expect(manage("library.save", { definition, expected: 0 })).rejects.toThrow();
  const pin = { ...target, expected: 0, linked: false };
  expect((await manage("workers.list", { projectId })).workers).toEqual([]);
  await manage("workers.save", { ...saved, definition: { ...reviewer, name: "primary" } });
  expect(await manage("library.pin", pin)).toMatchObject({ role: "custom", revision: 1 });
  await expect(manage("library.pin", pin)).rejects.toThrow();
  const second = await manage("library.save", {
    definition: { ...definition, instructions: "Review again" },
    expected: 1,
  });
  expect(await manage("library.history", { name: first.name })).toEqual([second, first]);
  expect(await manage("library.list", {})).toEqual([second]);
  const other = { ...pin, projectId: "proj_other", revision: 2 };
  expect(await manage("library.pin", other)).toEqual({ ...reviewer, revision: 1, instructions: "Review again" });
  expect(await manage("workers.list", { projectId })).toMatchObject({
    pins: [{ name: first.name, revision: 1 }],
    runs: [],
  });
  expect(
    parseFactory(await manage("factory.export", { projectId })).workers.find((w) => w.name === first.name)
      ?.instructions,
  ).toBe(first.instructions);
  await expect(manage("library.pin", { ...pin, revision: 2, expected: 1, linked: true })).rejects.toThrow();
  await manage("library.pin", { ...pin, revision: 2, expected: 1 });
  await manage("workers.save", {
    projectId,
    expected: 2,
    definition: { ...reviewer, role: "custom", instructions: "Local edit" },
  });
  expect((await manage("workers.list", { projectId })).pins).toEqual([]);
  expect((await manage("workers.list", { projectId: other.projectId })).pins).toEqual([
    { name: first.name, revision: 2 },
  ]);
  expect(await manage("library.list", {})).toEqual([second]);
});

it("keeps project execution settings through library updates and detaches only on local definition changes", async () => {
  const { manage } = setup();
  const shared = portable(reviewer);
  const execution = { machine: { type: "existing", hostId: "machine" }, workspace: { type: "checkout" } } as const;
  expect(portable({ ...reviewer, execution })).toEqual(shared);
  expect(shared).not.toHaveProperty("role");
  expect(shared).not.toHaveProperty("execution");
  expect(factoryContract["library.save"].input.shape.definition.safeParse({ ...shared, execution }).success).toBe(
    false,
  );
  await manage("library.save", { definition: shared, expected: 0 });
  await manage("library.pin", { ...target, expected: 0, linked: false });
  await manage("workers.save", { ...saved, definition: { ...reviewer, execution }, expected: 1 });
  expect((await manage("workers.list", { projectId })).pins).toEqual([{ name: reviewer.name, revision: 1 }]);
  await manage("library.save", { definition: { ...shared, title: "Updated" }, expected: 1 });
  const result = await manage("library.pin", { ...target, revision: 2, expected: 2, linked: false });
  expect(result).toEqual({ ...reviewer, title: "Updated", role: "foreman", execution, revision: 3 });
  expect((await manage("workers.list", { projectId })).pins).toEqual([{ name: reviewer.name, revision: 2 }]);
});

it("runs a library revision without modifying the project factory, even on an ID collision", async () => {
  const { manage, harness } = setup();
  await manage("workers.save", saved);
  const def = { ...portable(reviewer), instructions: "Global instructions" };
  await manage("library.save", { expected: 0, definition: def });
  const input = { ...request(), library: true as const };
  const preview = await manage("workers.destination", { ...target, library: true, origin: input.origin });
  const before = await manage("factory.export", { projectId });
  const run = await manage("workers.run", { ...input, destinationToken: preview.token });
  expect(run).toMatchObject({ state: "accepted", library: true, revision: 1 });
  expect(JSON.stringify(harness.inspection.sdk.callsTo("threads.spawn"))).toContain("Global instructions");
  expect(await manage("factory.export", { projectId })).toEqual(before);
  const overview = await manage("workers.overview", {});
  expect(overview.recent).toMatchObject([{ name: reviewer.name, projectId }]);
  expect(overview.projects).toMatchObject([
    { projectId, pins: [], latest: [], workers: [{ ...reviewer, revision: 1 }] },
  ]);
  await expect(
    manage("workers.run", {
      ...input,
      requestId: randomUUID(),
      origin: { kind: "automation", triggerId: "trg_a", eventId: "evt_a" },
    }),
  ).rejects.toThrow();
});
