import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../src/", import.meta.url));
export const sources = new Map(
  globSync("**/*.ts", { cwd: root }).map((file) => [
    file.replaceAll("\\", "/"),
    readFileSync(join(root, file), "utf8"),
  ]),
);

// Match object properties, excluding values such as the first branch of a ternary.
const attribute = /(?:^|[,{])\s*["']((?:bb|gen_ai|sentry|error|process|service|deployment)\.[\w.]+)["']\s*:/gm;
export const attributeKeys = new Set<string>();
for (const code of sources.values()) {
  for (const [, key] of code.matchAll(attribute)) {
    if (key) attributeKeys.add(key);
  }
}
