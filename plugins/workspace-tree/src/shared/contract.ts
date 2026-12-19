import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { MAX_PATHS, validPath } from "./paths";
const path = z.string().refine(validPath, "Invalid workspace path");
const directory = z.union([z.literal(""), path]);
const paths = z.array(path).max(MAX_PATHS);
const operation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("read"), expanded: paths }),
  z.object({ kind: z.enum(["file", "folder"]), target: path }),
  z.object({ kind: z.literal("rename"), source: path, target: path }),
  z.object({
    kind: z.enum(["copy", "move"]),
    sources: paths,
    target: directory,
    replace: paths,
  }),
  z.object({ kind: z.enum(["trash", "delete"]), sources: paths }),
]);
const entry = z.object({ path, folder: z.boolean(), link: z.boolean() });
const result = z.object({
  entries: z.array(entry),
  root: z.string(),
  separator: z.enum(["/", "\\"]),
  compact: z.boolean(),
  watching: z.boolean(),
  badges: z.record(z.string(), z.string()),
  warning: z.string(),
  changed: paths,
  conflicts: paths,
});
// A thread browses its checkout. The New thread screen has none yet and browses the project's folder.
const scope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("thread"), threadId: z.string(), environmentId: z.string() }),
  z.object({ kind: z.literal("project"), projectId: z.string() }),
]);
export type Entry = z.infer<typeof entry>;
export type Operation = z.infer<typeof operation>;
export type Result = z.infer<typeof result>;
export type Scope = z.infer<typeof scope>;
// `key` names the watch and the change signal it emits. See `watchKey`.
export const contract = defineRpcContract({
  run: {
    input: z.object({ root: z.string(), key: z.string(), operation }),
    output: result,
  },
});
// The server adds the folder's machine: files outside a thread checkout open from there.
export const tree = {
  input: z.object({ scope, operation }),
  output: result.extend({ hostId: z.string() }),
};

export const signals = {
  changed: { payload: z.object({ key: z.string() }) },
};
