import { expect, it } from "vite-plus/test";
import { makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { eventSchema } from "../src/core/sources";
import { startHost } from "./host";
import { projectId } from "./fixtures";

it("projects only allowlisted metadata, even when BB sends a full thread", async () => {
  const { cli, harness } = startHost();
  const { behavior } = harness;
  expect((await cli("create", "privacy", "--on", "bb.thread.created")).exitCode).toBe(0);
  expect((await cli("enable", "privacy", "--revision", "1")).exitCode).toBe(0);
  const thread = makeThreadResponse({
    id: "thr_secret",
    title: "PRIVATE_THREAD_NAME",
    environmentId: "PRIVATE_ENVIRONMENT",
    providerId: "codex",
    projectId,
    createdAt: Date.now(),
  });
  await behavior.emitThreadEvent("thread.created", { thread });
  const result = await cli("activity", "privacy", "--firings");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).not.toContain("PRIVATE_");
  expect(result.stdout).toContain("thr_secret");
  expect(eventSchema.safeParse(thread).success).toBe(false);
  expect(harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(0);
});

it("fails closed on invalid metadata and never logs the thread", async () => {
  const { cli, harness } = startHost();
  expect((await cli("create", "privacy", "--on", "bb.thread.created")).exitCode).toBe(0);
  const thread = makeThreadResponse({
    id: "thr_invalid",
    projectId,
    providerId: "PRIVATE".repeat(100),
    title: "PRIVATE",
  });
  await harness.behavior.emitThreadEvent("thread.created", { thread });
  expect(JSON.stringify(harness.logEntries)).toContain("dropped");
  expect(JSON.stringify(harness.logEntries)).not.toContain("PRIVATE");
});
