import { lstat, readFile } from "node:fs/promises";
import { join, extname } from "node:path";
// A file inside a package keeps its extension.
// oxlint-disable-next-line import/extensions
import { parse, type ParseError } from "jsonc-parser/lib/esm/main.js";
import { Minimatch } from "minimatch";
import { z } from "zod";
import { nameOf } from "../shared/paths";
import type { Entry } from "../shared/contract";
import { compareFileNames } from "./upstream";

const schema = z
  .object({
    "explorer.compactFolders": z.boolean().catch(true),
    "explorer.sortOrder": z.enum(["default", "mixed", "filesFirst", "type", "modified"]).catch("default"),
    "explorer.sortOrderLexicographicOptions": z.enum(["default", "upper", "lower", "unicode"]).catch("default"),
    "files.exclude": z
      .record(z.string(), z.union([z.boolean(), z.object({ when: z.string() })]).catch(false))
      .catch({}),
  })
  .catch({
    "explorer.compactFolders": true,
    "explorer.sortOrder": "default",
    "explorer.sortOrderLexicographicOptions": "default",
    "files.exclude": {},
  });

export function parsePreferences(text: string) {
  const errors: ParseError[] = [];
  const prefs = schema.parse(parse(text, errors, { allowTrailingComma: true }));
  const order = prefs["explorer.sortOrder"];
  const lex = prefs["explorer.sortOrderLexicographicOptions"];
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    caseFirst: lex === "upper" || lex === "lower" ? lex : "false",
  });
  const compare =
    lex === "unicode"
      ? (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
      : lex === "default"
        ? compareFileNames
        : collator.compare;
  const excludes = Object.entries(prefs["files.exclude"])
    .filter(([pattern, value]) => value && pattern.length <= 4096)
    .map(([pattern, value]) => ({
      matcher: new Minimatch(pattern, {
        dot: true,
        nocase: process.platform !== "linux",
        nonegate: true,
        nocomment: true,
        noext: true,
      }),
      when: typeof value === "object" ? value.when : null,
    }));
  return {
    compact: prefs["explorer.compactFolders"],
    order,
    warning: errors.length ? "Check .vscode/settings.json for syntax errors" : "",
    conditional: excludes.some((e) => e.when !== null),
    hidden(path: string, siblings: Set<string>) {
      return excludes.some(({ matcher, when }) => {
        if (!matcher.match(path)) return false;
        if (when === null) return true;
        const name = nameOf(path);
        return siblings.has(when.replaceAll("$(basename)", name.slice(0, name.length - extname(name).length)));
      });
    },
    sort(list: Entry[], times: Map<string, number>) {
      return list.sort((a, b) => {
        if (order !== "mixed" && a.folder !== b.folder) return (a.folder ? -1 : 1) * (order === "filesFirst" ? -1 : 1);
        const left = nameOf(a.path),
          right = nameOf(b.path);
        if (!a.folder && order === "modified") {
          const diff = (times.get(b.path) ?? 0) - (times.get(a.path) ?? 0);
          if (diff) return diff;
        }
        if (!a.folder && order === "type") {
          const diff = compare(extname(left), extname(right));
          if (diff) return diff;
        }
        return compare(left, right);
      });
    },
  };
}
export async function preferences(root: string) {
  const dir = join(root, ".vscode"),
    file = join(dir, "settings.json");
  try {
    if ((await lstat(dir)).isDirectory()) {
      const info = await lstat(file);
      if (info.isFile() && info.size <= 1024 * 1024) return parsePreferences(await readFile(file, "utf8"));
    }
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "ENOENT"))
      return {
        ...parsePreferences("{}"),
        warning: "Cannot read .vscode/settings.json",
      };
  }
  return parsePreferences("{}");
}
