import { existsSync, globSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { expect, test } from "vite-plus/test";
import collection from "./.bb/plugins.json" with { type: "json" };

const manifests = globSync("plugins/*/package.json");
// Plugins held back from npm. Each is private and left out of `pnpm bb:publish:check`.
const unreleased = new Set(["plugins/foundry"]);

function at(value: unknown, ...keys: string[]): unknown {
  for (const key of keys) value = typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  return value;
}
/** The file paths in a manifest value. A branding icon may instead be a BB icon name, which is skipped. */
function paths(value: unknown): string[] {
  const values: unknown[] = typeof value === "object" && value !== null ? Object.values(value) : [value];
  return values.filter((item) => typeof item === "string").filter((item) => item.startsWith("./"));
}

test("the BB collection lists every plugin once", () => {
  const expected = manifests.map((path) => ({
    name: basename(dirname(path)),
    source: "./" + dirname(path).replaceAll("\\", "/"),
  }));
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  expect([...collection.plugins].sort(byName)).toEqual(expected.sort(byName));
});

for (const manifest of manifests) {
  test(`${manifest} builds and ships as an independent BB plugin`, () => {
    const directory = dirname(manifest).replaceAll("\\", "/");
    const pkg: unknown = JSON.parse(readFileSync(manifest, "utf8"));
    expect(pkg).toMatchObject({
      name: `bb-plugin-${basename(directory)}`,
      license: "MIT",
      // npm provenance compares this with the GitHub repository, and the comparison is case-sensitive.
      repository: { url: "git+https://github.com/TechSquidTV/bb-plugins.git", directory },
      scripts: { build: "bb plugin build" },
    });
    expect(pkg).toMatchObject({
      homepage: `https://github.com/techsquidtv/bb-plugins/tree/main/${directory}#readme`,
      bugs: { url: "https://github.com/techsquidtv/bb-plugins/issues" },
    });
    for (const field of [["description"], ["engines", "bb"], ["engines", "bbPluginSdk"], ["bbMarketplace", "category"]])
      expect(at(pkg, ...field), field.join(".")).toBeTypeOf("string");
    expect(pkg).toHaveProperty("keywords", expect.arrayContaining(["bb-plugin"]));
    // Icons and marketplace screenshots live in the same directories in every plugin, and ship.
    // BB refuses to install a package whose entries are missing, and rebuilds the server from source
    // when the prebuilt bundle's SDK differs from its own. So the sources ship beside `dist`.
    const shipped = ["LICENSE", "PLUGIN_OVERVIEW.md", "src"];
    for (const path of paths(["server", "app", "host"].map((key) => at(pkg, "bb", key)))) {
      expect(path).toMatch(/^\.\/src\//);
      expect(existsSync(join(directory, path)), path).toBe(true);
    }
    const branding = at(pkg, "bb", "branding");
    for (const [folder, files] of [
      ["icons", [...paths(at(branding, "icon")), ...paths(at(branding, "experimental_icons"))]],
      ["screenshots", paths(at(pkg, "bbMarketplace", "screenshots"))],
    ] as const) {
      for (const path of files) expect(path).toMatch(new RegExp(`^\\./${folder}/[a-z0-9-]+\\.(svg|png)$`));
      for (const path of files) expect(existsSync(join(directory, path)), path).toBe(true);
      if (files.length) shipped.push(folder);
    }
    expect(pkg).toHaveProperty("files", expect.arrayContaining(shipped));
    expect(readFileSync(join(directory, "LICENSE"), "utf8")).toMatch(/^MIT License\b/);
    expect(at(pkg, "private") === true, "private").toBe(unreleased.has(directory));
  });
}
