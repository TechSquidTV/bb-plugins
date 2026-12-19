import { fileGlyph } from "../src/ui/icons/glyph";
import { layout, windowRows } from "../src/ui/viewport";
import { emptyResult, watchKey } from "../src/shared/workspace";
import { restore, initial, keyFor, filePath, reveal } from "../src/ui/state";
import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { actionSelection, clipboardPaths, flatten, hostPath, reconcile, select, treeSnapshot } from "../src/ui/tree";

test("a read shares rows with selection until expansion or inline editing changes the layout", () => {
  const data = emptyResult();
  data.entries = [
    { path: "src", folder: true, link: false },
    { path: "src/ui", folder: true, link: false },
    { path: "src/ui/app.ts", folder: false, link: false },
  ];
  const expanded = new Set(["src", "src/ui"]);
  const { rowsFor } = treeSnapshot(data, expanded);
  const rows = rowsFor(expanded);
  assert.equal(rowsFor(expanded), rows);
  assert.deepEqual(
    rows.map((row) => row.path),
    ["src/ui", "src/ui/app.ts"],
  );
  assert.deepEqual(
    rowsFor(new Set()).map((row) => row.path),
    ["src/ui"],
  );
  assert.deepEqual(
    rowsFor(expanded, "src").map((row) => row.path),
    ["src", "src/ui", "src/ui/app.ts"],
  );
  assert.equal(rowsFor(expanded), rows);
});

test("compact folder actions target the exact segment and preserve unrelated bulk selections", () => {
  const leaf = "src/components/buttons";
  const [row] = flatten(
    ["src", "src/components", leaf].map((path) => ({ path, folder: true, link: false })),
    new Set(),
  );
  assert.ok(row);
  assert.equal(row.path, leaf);
  const parent = actionSelection(initial(), row, "src");
  const target = actionSelection(parent, row, leaf);
  assert.deepEqual(target, { focus: leaf, anchor: leaf, selected: [leaf] });
  assert.deepEqual(actionSelection(target, row, "src"), parent);
  const bulk = { ...target, selected: [leaf, "docs"] };
  assert.deepEqual(actionSelection(bulk, row, leaf), bulk);
  assert.deepEqual(actionSelection({ ...bulk, selected: ["src", leaf] }, row, leaf), target);
});

test("selection survives sorting and refresh, then drops hidden children on collapse", () => {
  const entries = ["a", "a/b", "a/b/2", "a/b/3"].map((path) => ({
    path,
    folder: path.length < 4,
    link: false,
  }));
  const rows = flatten(entries, new Set(["a/b"]));
  const state = select(rows, { focus: "a/b/2", anchor: "a/b/2", selected: ["a/b/2"] }, "a/b/3", false, true);
  assert.deepEqual(state.selected, ["a/b/2", "a/b/3"]);
  assert.equal(reconcile(state, [...rows].reverse()), state);
  assert.deepEqual(reconcile(state, flatten(entries, new Set())), {
    focus: "a/b",
    anchor: "a/b",
    selected: [],
  });
});

test("panel reveals native and Monaco tabs only in the owning checkout", () => {
  const detail = {
    kind: "plugin",
    pluginId: "monaco-editor",
    tab: {
      id: "file-opener:monaco",
      context: { kind: "thread" },
      availability: "action",
    },
    params: {
      source: { kind: "workspace", environmentId: "worktree" },
      path: "src/a.ts",
    },
  } as const;
  assert.equal(filePath(detail, "other"), undefined);
  assert.equal(filePath(detail, "worktree"), "src/a.ts");
  assert.equal(filePath({ kind: "file", path: "foo" }), "foo");
  const thread = (threadId: string, environmentId: string) => ({ kind: "thread", threadId, environmentId }) as const;
  assert.notEqual(keyFor(thread("t", "worktree")), keyFor(thread("t", "other")));
  assert.notEqual(keyFor(thread("t", "worktree")), keyFor(thread("t2", "worktree")));
  const previous = initial();
  const next = reveal(previous, "src/lib/a.ts");
  assert.deepEqual([...next.expanded], ["src/lib", "src"]);
  assert.equal(previous.expanded.size, 0);
  assert.deepEqual(next.selected, ["src/lib/a.ts"]);
});

test("Seti resolves named files, compound suffixes, language IDs and safe defaults", () => {
  assert.equal(fileGlyph("src/README.md").id, "_info");
  assert.equal(fileGlyph("src/view.tsx").id, "_react");
  assert.equal(fileGlyph("lib/thing.TS").id, "_typescript");
  assert.notEqual(fileGlyph("thing.test.ts").id, fileGlyph("thing.ts").id);
  assert.equal(fileGlyph(".gitignore").id, "_git");
  assert.equal(fileGlyph("constructor").id, "_default");
  assert.equal(fileGlyph("logo.png").id, "_image");
});

test("virtual viewport bounds DOM work and preserves nested ancestors, focus and editing", () => {
  const entries = ["src", "src/ui", ...Array.from({ length: 10000 }, (_, i) => "src/ui/" + i)].map((path, i) => ({
    path,
    folder: i < 2,
    link: false,
  }));
  const rows = flatten(entries, new Set(["src", "src/ui"]), undefined, false);
  const map = layout(rows);
  const result = windowRows(rows, map, 12000, 480, 9999, undefined);
  assert.ok(result.indices.length < 40);
  assert.ok(result.indices.includes(9999));
  assert.deepEqual(result.sticky, [0, 1]);
  assert.ok(windowRows(rows, map, 12000, 480, 9999, 4).indices.includes(4));
});
test("persisted view validates paths and never restores a pending cut", () => {
  const v = restore(
    JSON.stringify({
      focus: "a",
      selected: ["a", "../bad", 5],
      expanded: ["folder", ".git"],
      scroll: 144,
      clip: { kind: "move", sources: ["a"] },
    }),
  );
  assert.deepEqual([...v.expanded], ["folder"]);
  assert.deepEqual(v.selected, ["a"]);
  assert.equal(v.scroll, 144);
  assert.equal(v.clip, undefined);
  assert.deepEqual(restore("bad"), initial());
});
test("copy paths uses host separators with no local resolution", () => {
  const paths = ["src/a b", "src/c"];
  assert.equal(
    clipboardPaths({ root: "C:\\work\\", separator: "\\" }, paths, true),
    "C:\\work\\src\\a b\nC:\\work\\src\\c",
  );
  assert.equal(clipboardPaths({ root: "/remote", separator: "/" }, paths, false), paths.join("\n"));
  assert.equal(hostPath({ root: "/remote", separator: "/" }, "src/c"), "/remote/src/c");
});

test("threads and projects keep separate views and watches, and threads share a checkout's watch", () => {
  const thread = { kind: "thread", threadId: "t", environmentId: "e" } as const;
  const project = { kind: "project", projectId: "e" } as const;
  // Views saved before projects existed keep their keys.
  assert.equal(keyFor(thread), JSON.stringify(["t", "e"]));
  assert.notEqual(keyFor(project), keyFor(thread));
  assert.notEqual(watchKey(project), watchKey(thread));
  assert.equal(watchKey({ ...thread, threadId: "t2" }), watchKey(thread));
});
