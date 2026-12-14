import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { experimental_BbHttpError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { z } from "zod";

// Build outside the workspace. No tsconfig paths, workspace dependencies or source imports.
const directory = mkdtempSync(join(tmpdir(), "bb-reader-"));
const manifest = z.object({ name: z.string(), version: z.string() }).passthrough();
const read = (file: string) => manifest.parse(JSON.parse(readFileSync(file, "utf8")));
const run = (command: string, ...args: string[]) => execFileSync(command, args, { cwd: directory, stdio: "inherit" });

try {
  const { name, version } = read("package.json");
  const archive = name + "-" + version + ".tgz";
  execFileSync("pnpm", ["pack", "--pack-destination", directory], { stdio: "inherit" });
  run("tar", "-xzf", archive, "--strip-components=3", "package/examples/reader-probe");
  const file = join(directory, "package.json");
  const probe = read(file);
  const devDependencies = Object.fromEntries(
    ["@get-bb/plugin-sdk", "@types/node", "@types/better-sqlite3"].map((pkg) => [
      pkg,
      read("node_modules/" + pkg + "/package.json").version,
    ]),
  );
  writeFileSync(file, JSON.stringify({ ...probe, dependencies: { [name]: "file:./" + archive }, devDependencies }));
  run("pnpm", "install", "--ignore-scripts");
  run(
    "tsc",
    "--noEmit",
    "--strict",
    "--target",
    "es2022",
    "--module",
    "esnext",
    "--moduleResolution",
    "bundler",
    "--skipLibCheck",
    "--types",
    "node",
    "server.ts",
  );
  run("bb", "plugin", "build");
  const bundle: unknown = await import(pathToFileURL(join(directory, "dist/server.js")).href);
  const entry = z.object({ default: z.custom<(bb: BbPluginApi) => void>((value) => typeof value === "function") });
  await checkProbe(entry.parse(bundle).default);
} finally {
  rmSync(directory, { recursive: true, force: true });
}

async function checkProbe(start: (bb: BbPluginApi) => void) {
  const subscriptionId = "sub_test";
  const projectId = "proj_a";
  const grant = {
    subscriptionId,
    triggerId: "trg_test",
    type: "bb.thread.created",
    revision: 1,
    state: "active",
    initialCursor: "start",
  };
  let outcome: "ok" | "foreign" | "expired" | "revoked" = "ok";
  const reads: string[] = [];
  const { bb, harness } = createFakePluginHost({
    pluginId: "trigger-reader-probe",
    sdk: {
      plugins: {
        async callRpc({ pluginId, method, input, outputSchema }) {
          assert.equal(pluginId, "foundry");
          if (method === "foundry.subscriptions") {
            const match = z.object({ projectId: z.string() }).parse(input).projectId === projectId;
            return outputSchema.parse({ subscriptions: match && outcome !== "revoked" ? [grant] : [] });
          }
          assert.equal(method, "foundry.read");
          reads.push(z.object({ cursor: z.string() }).parse(input).cursor);
          if (outcome === "revoked")
            throw new experimental_BbHttpError({
              status: 403,
              code: "forbidden",
              message: "subscription_forbidden",
              body: null,
            });
          if (outcome === "expired") {
            const issues = ["oldestCursor", "tailCursor"].map((field) => ({
              path: [field],
              message: field + "-token",
            }));
            const error = { code: "conflict", message: "cursor_expired", issues };
            throw new experimental_BbHttpError({
              status: 409,
              code: "conflict",
              message: error.message,
              body: { error },
            });
          }
          const event = {
            schemaVersion: 1,
            id: "evt_test",
            projectId: outcome === "foreign" ? "proj_b" : projectId,
            type: grant.type,
            subject: "thr_test",
            occurredAt: "2026-01-01T00:00:00Z",
            data: { providerId: "codex", scope: "root" },
          };
          return outputSchema.parse({
            firings: [{ id: "fire_test", triggerId: grant.triggerId, revision: 1, event }],
            nextCursor: outcome === "foreign" ? "wrong" : "saved",
            hasMore: false,
          });
        },
      },
    },
  });
  try {
    start(bb);
    const readPage = async (project: string) => {
      const result = await harness.behavior.runCli([
        "read",
        "--subscription",
        subscriptionId,
        "--project",
        project,
        "--commit",
      ]);
      assert.equal(result.exitCode, 0);
      return z
        .array(z.object({ committed: z.boolean().optional(), error: z.string().optional() }))
        .parse(JSON.parse(result.stdout));
    };
    assert.deepEqual(await readPage(projectId), [{ committed: true }]);
    assert.deepEqual(await readPage("proj_b"), [{ error: "no_cursor" }]);
    const reset = await harness.behavior.runCli(["reset", "--project", "proj_b"]);
    assert.equal(reset.exitCode, 0);
    assert.deepEqual(JSON.parse(reset.stdout), { cleared: 0 });
    outcome = "foreign";
    assert.deepEqual(await readPage(projectId), [{ error: "project_mismatch" }]);
    outcome = "expired";
    assert.deepEqual(await readPage(projectId), [{ error: "cursor_expired" }]);
    outcome = "revoked";
    assert.deepEqual(await readPage(projectId), [{ error: "forbidden" }]);
    assert.deepEqual(reads, ["start", "saved", "saved", "saved"]);
  } finally {
    await harness.lifecycle.dispose();
  }
}
