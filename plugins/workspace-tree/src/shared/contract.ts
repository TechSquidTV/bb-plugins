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
export type Entry = z.infer<typeof entry>;
export type Operation = z.infer<typeof operation>;
export type Result = z.infer<typeof result>;
export const contract = defineRpcContract({
  run: {
    input: z.object({ root: z.string(), environmentId: z.string(), operation }),
    output: result,
  },
});
export const request = z.object({
  threadId: z.string(),
  environmentId: z.string(),
  operation,
});

export const signals = {
  changed: { payload: z.object({ environmentId: z.string() }) },
};
