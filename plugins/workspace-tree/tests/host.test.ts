import { WatchPool } from "../src/host/watch";
import { parsePreferences } from "../src/host/preferences";
import { test, onTestFinished } from "vite-plus/test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { run, parseStatus } from "../src/host/filesystem";
import { fixture } from "./fixture";
import { contract } from "../src/shared/contract";
import { roots } from "../src/shared/paths";
import { flatten, selectRange, remap } from "../src/ui/tree";
import { incrementFileName, compareFileNames } from "../src/host/upstream";

function temporary() {
  const root = mkdtempSync(join(tmpdir(), "bb-explorer-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const read = (root: string, ...expanded: string[]) => run(root, { kind: "read", expanded });
test("real Git conflict, rename, staged, modified, untracked and ignored paths stay local to a worktree", async () => {
  const root = temporary(),
    other = temporary();
  const git = fixture(root);
  git("worktree", "add", "--detach", other, "HEAD");
  const a = await read(root);
  const b = await read(other);
  assert.deepEqual({ ...b.badges }, {});
  assert.equal(a.badges["zz-fixture"], "!");
  assert.equal(a.badges["zz-fixture/pkg"], undefined);
  assert.equal(a.entries.length, 1);
  const dir = join(root, "zz-fixture");
  const result = await read(dir, "pkg", "pkg/compact", "pkg/compact/src");
  assert.deepEqual(
    { ...result.badges },
    {
      "conflict.txt": "!",
      "new name.txt": "R",
      "added.txt": "A",
      "modified.txt": "M",
      ignored: "I",
      pkg: "U",
      "pkg/compact": "U",
      "pkg/compact/src": "U",
      "pkg/compact/src/untracked": "U",
    },
  );
  const rows = flatten(result.entries, new Set(["pkg/compact/src"]));
  assert.deepEqual(rows[1]?.parts, ["pkg", "pkg/compact", "pkg/compact/src"]);
  assert.deepEqual(selectRange(rows, "pkg/compact/src/file10", "pkg"), [
    "pkg/compact/src",
    "pkg/compact/src/file2",
    "pkg/compact/src/file10",
  ]);
  writeFileSync(join(other, "zz-fixture", "modified.txt"), "second");
  assert.equal((await read(other)).badges["zz-fixture"], "M");
  assert.equal((await read(root)).badges["zz-fixture"], "!");
  git("-C", other, "switch", "--detach", "other");
  assert.equal((await read(other, "zz-fixture")).badges["zz-fixture/modified.txt"], "M");
});
test("a folder outside Git reads without a warning in any locale", async () => {
  const root = temporary();
  const locale = process.env["LC_ALL"];
  process.env["LC_ALL"] = "de_DE.UTF-8";
  onTestFinished(() => {
    if (locale === undefined) delete process.env["LC_ALL"];
    else process.env["LC_ALL"] = locale;
  });
  writeFileSync(join(root, "note.txt"), "");
  const result = await read(root);
  assert.equal(result.warning, "");
  assert.deepEqual(result.badges, {});
});
test("status parses nul-separated unusual names without treating rename origins as changes", () => {
  assert.deepEqual(
    { ...parseStatus("R  a/b c\0x/y\0?? a/line\nbreak\0UU a/bad\0") },
    { a: "!", "a/b c": "R", "a/line\nbreak": "U", "a/bad": "!" },
  );
});
test("default Explorer ordering and simple incremental names", () => {
  assert.deepEqual(["f2", "f10", "F02", "f1"].sort(compareFileNames), ["f1", "F02", "f2", "f10"]);
  assert.equal(incrementFileName("a copy 7.ts", false), "a copy 8.ts");
  assert.equal(incrementFileName("x.y", true), "x.y copy");
  assert.equal(incrementFileName(".env", false), ".env copy");
  assert.equal(incrementFileName("c copy 0", false), "c copy");
});
test("transactions preflight conflicts, avoid clobbering, reduce nested selections and remap expanded paths", async () => {
  const root = temporary();
  const target = "a/b/file.txt";
  await run(root, { kind: "file", target });
  await assert.rejects(run(root, { kind: "file", target }));
  await run(root, { kind: "folder", target: "out" });
  assert.deepEqual(roots(["a", "a/b", "aa", "a"]), ["a", "aa"]);
  const copy = await run(root, {
    kind: "copy",
    sources: ["a", target],
    target: "",
    replace: [],
  });
  assert.deepEqual(copy.changed, ["a copy"]);
  await run(root, {
    kind: "copy",
    sources: [target],
    target: "out",
    replace: [],
  });
  const move = await run(root, {
    kind: "move",
    sources: ["a copy", target],
    target: "out",
    replace: [],
  });
  assert.deepEqual(move.conflicts, ["out/file.txt"]);
  assert.deepEqual(move.changed, []);
  await assert.rejects(run(root, { kind: "move", sources: ["a"], target: "a/b", replace: [] }));
  await run(root, { kind: "rename", source: "a", target: "new" });
  assert.equal(readFileSync(join(root, remap(target, "a", "new")), "utf8"), "");
  await run(root, { kind: "delete", sources: ["new", "new/b"] });
  assert.deepEqual(
    flatten((await read(root)).entries, new Set()).flatMap((e) => e.parts),
    ["a copy", "a copy/b", "out"],
  );
});
test("delete accepts workspace files and rejects root, traversal and Git metadata", () => {
  const accepts = (path: string) =>
    contract.run.input.safeParse({
      root: "/checkout",
      environmentId: "worktree",
      operation: { kind: "delete", sources: [path] },
    }).success;
  assert.equal(accepts("src/index.ts"), true);
  for (const path of ["", "../x", "a//b", ".git/config", "/tmp", "a/..", "a\\b"]) {
    assert.equal(accepts(path), false, JSON.stringify(path));
  }
});

test("preflight the whole deletion before removing the first item", async () => {
  const root = temporary();
  const first = join(root, "first");
  writeFileSync(first, "keep");
  await assert.rejects(run(root, { kind: "delete", sources: ["first", "missing"] }), { code: "ENOENT" });
  assert.equal(readFileSync(first, "utf8"), "keep");
});

test("reject writes through directory symlinks", async () => {
  const root = temporary();
  mkdirSync(join(root, "workspace"));
  symlinkSync(root, join(root, "workspace", "link"), "dir");
  await assert.rejects(run(join(root, "workspace"), { kind: "file", target: "link/escape" }));
});
test("lazy probes omit siblings while preserving a compact chain", async () => {
  const root = temporary();
  mkdirSync(join(root, "a/b/c"), { recursive: true });
  mkdirSync(join(root, "other/one"), { recursive: true });
  mkdirSync(join(root, "other/two"), { recursive: true });
  const snapshot = await read(root);
  assert.deepEqual(
    flatten(snapshot.entries, new Set()).map((r) => r.path),
    ["a/b/c", "other"],
  );
  assert.equal(
    snapshot.entries.some((e) => e.path === "other/one"),
    false,
  );
  assert.ok((await read(root, "other")).entries.some((e) => e.path === "other/one"));
});
test("a new conflict after confirmation stops the entire move", async () => {
  const root = temporary();
  for (const target of ["one", "two", "out/one", "out/two"]) await run(root, { kind: "file", target });
  const result = await run(root, {
    kind: "move",
    target: "out",
    sources: ["one", "two"],
    replace: ["out/one"],
  });
  assert.deepEqual(result.conflicts, ["out/one", "out/two"]);
  assert.deepEqual(result.changed, []);
});

test("a multi-item copy that fails partway reports the items that finished", async () => {
  const root = temporary();
  for (const target of ["one", "two/file", "out/keep"]) await run(root, { kind: "file", target });
  chmodSync(join(root, "two"), 0o000);
  onTestFinished(() => chmodSync(join(root, "two"), 0o755));
  const result = await run(root, { kind: "copy", sources: ["one", "two"], target: "out", replace: [] });
  assert.deepEqual(result.changed, ["out/one"]);
  assert.match(result.warning, /^Stopped after 1 of 2 items: /);
  await assert.rejects(run(root, { kind: "copy", sources: ["two"], target: "out", replace: [] }));
});
test("a failed rename removes the parent directories it created", async () => {
  const root = temporary();
  await run(root, { kind: "file", target: "locked/a" });
  chmodSync(join(root, "locked"), 0o555);
  onTestFinished(() => chmodSync(join(root, "locked"), 0o755));
  await assert.rejects(run(root, { kind: "rename", source: "locked/a", target: "new/deep/a" }));
  assert.deepEqual(
    (await read(root)).entries.map((e) => e.path),
    ["locked"],
  );
});
test("a permanent delete reports the removed sources", async () => {
  const root = temporary();
  for (const target of ["one", "two/file"]) await run(root, { kind: "file", target });
  const result = await run(root, { kind: "delete", sources: ["one", "two", "two/file"] });
  assert.deepEqual(result.changed, ["one", "two"]);
  assert.equal(result.warning, "");
});

test("host preferences apply before compact probing and support conditional sibling exclusions", async () => {
  const root = temporary();
  mkdirSync(join(root, ".vscode"));
  mkdirSync(join(root, "src", "nested"), { recursive: true });
  for (const file of ["out.js", "out.ts", "other.js", "src/noise.log"]) writeFileSync(join(root, file), "");
  const file = join(root, ".vscode/settings.json");
  writeFileSync(
    file,
    `{
  // Test VS Code JSONC
  "files.exclude":{".vscode":true,"**/*.log":true,"*.js":{"when":"$(basename).ts"}},
  "explorer.sortOrder":"filesFirst",
 }`,
  );
  const result = await read(root);
  assert.deepEqual(
    flatten(result.entries, new Set()).map((r) => r.path),
    ["other.js", "out.ts", "src/nested"],
  );
  writeFileSync(file, '{"explorer.compactFolders": false}');
  const flat = await read(root, "src");
  assert.equal(flat.compact, false);
  assert.ok(flat.entries.some((r) => r.path === "out.js"));
  assert.ok(parsePreferences("{bad").warning);
});
test("type, mixed, and modified sorting use natural ties", () => {
  const entries = ["a.ts", "z.css", "dir"].map((path) => ({
    path,
    folder: path === "dir",
    link: false,
  }));
  const sort = (order: string) =>
    parsePreferences(JSON.stringify({ "explorer.sortOrder": order }))
      .sort(
        [...entries],
        new Map([
          ["z.css", 2],
          ["a.ts", 1],
        ]),
      )
      .map((e) => e.path);
  assert.deepEqual(sort("mixed"), ["a.ts", "dir", "z.css"]);
  for (const order of ["type", "modified"]) assert.deepEqual(sort(order), ["dir", "z.css", "a.ts"]);
});
test("watch pool deduplicates subscriptions, publishes scoped signals and disposes on failure", async () => {
  const pool = new WatchPool(async (root) => [root, root + "/.git"]);
  const listeners: Parameters<Parameters<WatchPool["ensure"]>[2]["experimental_watch"]>[1][] = [];
  const events: string[] = [];
  let disposed = 0;
  const ctx: Parameters<WatchPool["ensure"]>[2] = {
    async experimental_watch(_, listener) {
      listeners.push(listener);
      return {
        async dispose() {
          disposed++;
        },
      };
    },
    async experimental_emitSignal(_, payload) {
      events.push(payload.environmentId);
    },
  };
  assert.deepEqual(await Promise.all([pool.ensure("/a", "first", ctx), pool.ensure("/a", "first", ctx)]), [true, true]);
  assert.equal(listeners.length, 2);
  await listeners[0]!({ kind: "rescan-required" });
  await listeners[1]!({ kind: "watch-error", message: "gone" });
  await listeners[0]!({ kind: "rescan-required" });
  assert.deepEqual(events, ["first", "first"]);
  assert.equal(disposed, 2);
  assert.equal(
    await pool.ensure("/b", "other", {
      ...ctx,
      async experimental_watch() {
        throw new Error("offline");
      },
    }),
    false,
  );
  await pool.dispose();
});
