import { connect, githubScope, signHmac } from "./webhook-fixture";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import { startHost } from "./host";
import { projectId } from "./fixtures";

const activity = z.object({
  items: z.array(z.object({ eventId: z.string(), reason: z.string(), subject: z.string() })),
});

afterEach(() => {
  vi.useRealTimers();
});

it("uses the agent CLI to preview, enable, diagnose and recover after reload", async () => {
  const host = startHost();
  const { json, emit, reload } = host;
  expect(JSON.stringify(await json("sources"))).toContain("bb.thread.created");
  expect(JSON.stringify(await json("describe", "bb.thread.created"))).toContain("providerId");
  await json("create", "new-codex", "--on", "bb.thread.created", "--where", "providerId=codex");
  expect(await json("test", "new-codex", "--sample")).toMatchObject({ reason: "disabled" });
  await emit("thr_disabled");
  await json("enable", "new-codex", "--revision", "1");
  await emit("thr_other", "claude-code");
  await emit("thr_foreign", "codex", "proj_other");
  await emit("thr_demo");
  await reload();
  await emit("thr_demo");
  const raw = await host.cli("activity", "new-codex", "--firings");
  expect(raw.stdout).not.toContain("PRIVATE_");
  const { items } = activity.parse(JSON.parse(raw.stdout));
  expect(items.map(({ subject }) => subject)).toEqual(["thr_demo"]);
  const [match] = items;
  expect(await json("inspect", "new-codex", "--event", match?.eventId ?? "")).toMatchObject({
    duplicateCount: 1,
    event: { projectId, subject: "thr_demo" },
  });
  expect(host.harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
});

it("shares only future matches with two separately authorized plugins", async () => {
  const host = startHost();
  const { json, cli, emit, reload, consumer } = host;
  const first = consumer("first-reader");
  const second = consumer("second-reader");
  await json("create", "all-threads", "--on", "bb.thread.created");
  await json("enable", "all-threads", "--revision", "1");
  await emit("thr_before");
  for (const pluginId of ["first-reader", "second-reader"]) {
    const args = ["subscribe", "all-threads", "--plugin", pluginId, "--revision", "1"];
    await json(...args, "--preview");
    expect((await first.subscriptions({ projectId })).subscriptions.length).toBe(pluginId === "first-reader" ? 0 : 1);
    await json(...args, "--confirm");
  }
  const initial = async (client: typeof first) => {
    const [grant] = (await client.subscriptions({ projectId })).subscriptions;
    if (!grant) throw new Error("No grant");
    return { subscriptionId: grant.subscriptionId, cursor: grant.initialCursor };
  };
  const a = await initial(first);
  const b = await initial(second);
  await json("create", "foreign", "--on", "bb.thread.created", "--project", "proj_other");
  await json("enable", "foreign", "--revision", "1", "--project", "proj_other");
  await emit("thr_elsewhere", "codex", "proj_other");
  expect(await first.read(a)).toEqual({ firings: [], nextCursor: a.cursor, hasMore: false });
  await emit("thr_after");
  const page = await first.read(a);
  expect(page.firings.map(({ event }) => event.subject)).toEqual(["thr_after"]);
  expect(page.firings[0]?.id).toMatch(/^fire_[0-9a-f]{64}$/);
  await emit("thr_unrelated", "codex", "proj_other");
  expect((await first.read({ ...a, cursor: page.nextCursor })).nextCursor).toBe(page.nextCursor);
  await reload();
  expect((await first.read(a)).firings).toEqual(page.firings);
  expect((await first.read({ ...a, cursor: page.nextCursor })).firings).toEqual([]);
  expect((await second.read(b)).firings).toEqual(page.firings);
  await expect(second.read(a)).rejects.toThrow();
  expect((await cli("unsubscribe", b.subscriptionId)).exitCode).toBe(0);
  await expect(second.read(b)).rejects.toThrow();
  expect((await first.read(a)).firings).toEqual(page.firings);
  expect(host.harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
});

it("lets one reader consume GitHub, Sentry and schedule firings without private payload fields", async () => {
  const host = startHost();
  const { json, harness, consumer } = host;
  const installation = "b2ad44c3-f121-4e32-aad0-9691d1526b4f";
  const gh = await connect(host, githubScope("91"), "gh-fixture-secret");
  const sn = await connect(
    host,
    { type: "sentry.issue", projectId, config: { installationId: installation, sentryProjectId: "7" } },
    "sentry-fixture-secret",
  );
  const triggers = [
    ["gh", "--webhook", gh, "--on", "github.issue", "--where", "repositoryId=91", "--where", "action=opened"],
    [
      "sentry",
      "--webhook",
      sn,
      "--on",
      "sentry.issue",
      "--where",
      `installationId=${installation}`,
      "--where",
      "sentryProjectId=7",
      "--where",
      "action=created",
    ],
    ["tick", "--on", "cron.tick", "--where", "cron=* * * * *", "--where", "timeZone=UTC"],
  ];
  const reader = consumer("dashboard");
  for (const [name, ...args] of triggers) {
    await json("create", name ?? "", ...args);
    await json("enable", name ?? "", "--revision", "1");
    await json("subscribe", name ?? "", "--revision", "1", "--plugin", "dashboard", "--confirm");
  }
  const grants = (await reader.subscriptions({ projectId })).subscriptions;
  expect(grants.map(({ type }) => type).sort()).toEqual(["cron.tick", "github.issue", "sentry.issue"]);

  const github = Buffer.from(
    JSON.stringify({
      action: "opened",
      repository: { id: 91, full_name: "PRIVATE_REPO" },
      sender: { id: 1 },
      issue: {
        id: 4200000001,
        number: 17,
        user: { id: 55, login: "PRIVATE_AUTHOR" },
        title: "PRIVATE_TITLE",
        labels: [],
      },
    }),
  );
  const sentry = Buffer.from(
    JSON.stringify({
      action: "created",
      installation: { uuid: installation.toUpperCase() },
      data: { issue: { id: "123", project: { id: "7", name: "PRIVATE_PROJECT" }, title: "PRIVATE_TITLE" } },
    }),
  );
  const hmac = (secret: string, body: Buffer) => signHmac(secret, body);
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(
      (
        await harness.behavior.fetchHttp("POST", "/webhook", {
          body: github,
          headers: {
            "x-foundry-webhook": gh,
            "content-type": "application/json",
            "x-github-event": "issues",
            "x-hub-signature-256": "sha256=" + hmac("gh-fixture-secret", github),
          },
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await harness.behavior.fetchHttp("POST", "/webhook", {
          body: sentry,
          headers: {
            "x-foundry-webhook": sn,
            "content-type": "application/json",
            "sentry-hook-resource": "issue",
            "sentry-hook-signature": hmac("sentry-fixture-secret", sentry),
          },
        })
      ).status,
    ).toBe(204);
  }
  vi.useFakeTimers({ now: new Date("2026-12-12T10:00:30Z"), toFake: ["setTimeout", "clearTimeout", "Date"] });
  void harness.behavior.runService("schedules");
  await vi.advanceTimersByTimeAsync(30_000);

  const read = await Promise.all(
    grants.map(async (grant) => ({
      type: grant.type,
      page: await reader.read({ subscriptionId: grant.subscriptionId, cursor: grant.initialCursor }),
    })),
  );
  expect(JSON.stringify(read)).not.toContain("PRIVATE_");
  const byType = Object.fromEntries(read.map(({ type, page }) => [type, page.firings.map(({ event }) => event)]));
  expect(byType["github.issue"]).toMatchObject([
    { subject: "4200000001", data: { repositoryId: "91", action: "opened", authorId: "55", issueNumber: 17 } },
  ]);
  expect(byType["sentry.issue"]).toMatchObject([
    { data: { installationId: installation, sentryProjectId: "7", action: "created" } },
  ]);
  expect(byType["cron.tick"]).toMatchObject([
    { occurredAt: "2026-12-12T10:01:00.000Z", data: { cron: "* * * * *", timeZone: "UTC" } },
  ]);
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
});

it("finds misses by event ID and guards draft cleanup", async () => {
  const { json, error, emit } = startHost();
  const create = ["create", "draft", "--on", "bb.thread.created", "--where", "providerId=codex"];
  const discard = ["discard", "draft", "--revision", "1"];
  await json(...create);
  await json(...discard);
  expect(await json("list")).toMatchObject({ items: [] });
  await json(...create);
  await json("enable", "draft", "--revision", "1");
  expect(await error(...discard)).toMatchObject({ code: "trigger_in_use" });
  await emit("thr_miss", "other");
  const [miss] = activity.parse(await json("activity", "draft")).items;
  expect(miss?.reason).toBe("mismatch");
  const evidence = await json("inspect", "draft", "--event", miss?.eventId ?? "");
  expect(evidence["compared"]).toContainEqual({ field: "providerId", expected: "codex", actual: "other" });
  await emit("thr_hit");
  await json("disable", "draft");
  expect(await error(...discard)).toMatchObject({ code: "trigger_in_use" });
});
