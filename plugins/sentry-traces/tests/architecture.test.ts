import { readFileSync } from "node:fs";
import { attributeKeys, sources } from "./source";
import { posix } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { scrubbedBySentry } from "./helpers";

/**
 * The layering the source is organized by. `core/` is pure event-to-trace
 * logic: it does not know about bb, Sentry, providers or the export loop.
 * `integrations/` reads what other plugins answer or report; `export/` decides what to
 * send and when. Nothing below `export/` depends on `export/`.
 */
interface Node {
  /** Files under src this file imports, as paths relative to src. */
  local: string[];
  /** Packages and builtins it imports. */
  packages: string[];
}

const graph = new Map<string, Node>();
for (const [file, code] of sources) {
  const local: string[] = [];
  const packages: string[] = [];
  for (const match of code.matchAll(/(?:from\s+|import\()\s*"([^"]+)"/g)) {
    const spec = match[1];
    if (spec === undefined) continue;
    if (spec === "../package.json" && file === "version.ts") continue;
    if (spec.startsWith(".")) local.push(`${posix.join(posix.dirname(file), spec)}.ts`);
    else packages.push(spec);
  }
  graph.set(file, { local, packages });
}

function cycles(): string[] {
  const state = new Map<string, "open" | "done">();
  const stack: string[] = [];
  const found: string[] = [];
  const visit = (file: string) => {
    state.set(file, "open");
    stack.push(file);
    for (const dep of graph.get(file)?.local ?? []) {
      if (!graph.has(dep)) throw new Error(`${file} imports ${dep}, which does not exist`);
      if (state.get(dep) === "open") found.push([...stack.slice(stack.indexOf(dep)), dep].join(" -> "));
      else if (!state.has(dep)) visit(dep);
    }
    stack.pop();
    state.set(file, "done");
  };
  for (const file of graph.keys()) if (!state.has(file)) visit(file);
  return found;
}

describe("architecture", () => {
  it("has no import cycles", () => {
    expect(cycles()).toEqual([]);
  });

  it("keeps core to itself and to Node's builtins", () => {
    for (const [file, node] of graph) {
      if (!file.startsWith("core/")) continue;
      const outside = node.local.filter((dep) => !dep.startsWith("core/"));
      expect(outside, file).toEqual([]);
      for (const pkg of node.packages) expect(pkg.startsWith("node:"), `${file} imports ${pkg}`).toBe(true);
    }
  });

  it("keeps integrations from depending on export", () => {
    for (const [file, node] of graph) {
      if (!file.startsWith("integrations/")) continue;
      expect(
        node.local.filter((dep) => dep.startsWith("export/")),
        file,
      ).toEqual([]);
    }
  });

  it("keeps the bb SDK to the modules that talk to bb", () => {
    const allowed = new Set([
      "server.ts",
      "cli.ts",
      "dashboard-rpc.ts",
      "settings.ts",
      "storage.ts",
      "export/host-info.ts",
      "export/models.ts",
      "export/read.ts",
      "export/types.ts",
      "integrations/providers/rpc.ts",
      "integrations/workflows/client.ts",
    ]);
    for (const [file, node] of graph) {
      if (node.packages.includes("@get-bb/plugin-sdk")) expect(allowed.has(file), file).toBe(true);
    }
  });

  it("calls no plugin but bb's bundled Workflows: other plugins report to this one", () => {
    const callers = [...sources].filter(([, code]) => code.includes("callRpc")).map(([file]) => file);
    expect(callers).toEqual(["integrations/workflows/client.ts"]);
    const client = sources.get("integrations/workflows/client.ts")!;
    const ids = [...client.matchAll(/pluginId:\s*([^,}\s]+)/g)].map((match) => match[1]);
    expect(new Set(ids)).toEqual(new Set(["WORKFLOWS_PLUGIN_ID"]));
    expect(client).toContain('const WORKFLOWS_PLUGIN_ID = "workflows";');
  });

  it("names no attribute that Sentry's default data scrubbing would drop", () => {
    // A key such as `bb.context.used_tokens` never reached a project with default settings.
    const keys = [...sources.values()].flatMap((code) => [
      ...code.matchAll(/"((?:bb|gen_ai|sentry)\.[A-Za-z0-9_.]+)"/g),
    ]);
    const dropped = keys.map((match) => match[1]!).filter(scrubbedBySentry);
    expect(keys.length).toBeGreaterThan(50);
    expect(dropped).toEqual([]);
  });

  it("documents every emitted attribute in the attribute tables", () => {
    const documented = new Set(
      readFileSync(new URL("../docs/attributes.md", import.meta.url), "utf8")
        .split("\n")
        .filter((line) => line.startsWith("|"))
        .flatMap((line) => [...(line.split("|")[1] ?? "").matchAll(/`([^`]+)`/g)].map((match) => match[1])),
    );
    expect(attributeKeys.size).toBeGreaterThan(50);
    expect([...attributeKeys].filter((key) => !documented.has(key)).sort()).toEqual([]);
  });
});
