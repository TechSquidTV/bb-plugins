import { z } from "zod";
import { id, label } from "../core/schema";

// Reusable text resources from BB's prompt input. Uploads and another thread's storage are not portable.
const title = label(1024);
const resource = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("thread"), label: title, threadId: id, projectId: id.optional() }),
  z.strictObject({ kind: z.literal("project"), label: title, projectId: id }),
  z.strictObject({ kind: z.literal("section"), label: title, sectionId: id }),
  z.strictObject({
    kind: z.literal("path"),
    label: title,
    path: label(4096),
    source: z.literal("workspace"),
    entryKind: z.enum(["file", "directory"]),
  }),
  z.strictObject({
    kind: z.literal("command"),
    label: title,
    name: id,
    trigger: z.enum(["/", "$"]),
    origin: z.enum(["builtin", "project", "user"]),
    source: z.enum(["skill", "command"]),
    argumentHint: z.string().max(2048).nullable(),
  }),
  z.strictObject({
    kind: z.literal("plugin"),
    label: title,
    pluginId: id,
    itemId: z
      .string()
      .max(1024)
      .regex(/^[^:]+:.+$/),
    icon: z.string().max(1024).nullable().optional(),
  }),
]);
export const mentions = z
  .array(z.strictObject({ start: z.int().nonnegative(), end: z.int().positive(), resource }))
  .max(100);
type References = z.infer<typeof mentions>;
export function validRanges({
  instructions,
  mentions = [],
}: {
  instructions: string;
  mentions?: References | undefined;
}) {
  let offset = 0;
  for (const { start, end, resource } of mentions) {
    if (start < offset || end <= start || end > instructions.length) return false;
    const token = instructions.slice(start, end);
    if (resource.kind === "command") {
      if (token !== resource.trigger + resource.name) return false;
    } else if (resource.kind === "path") {
      if (token !== "@" + resource.path) return false;
    } else if (resource.kind === "thread" || resource.kind === "project" || resource.kind === "section") {
      const target =
        resource.kind === "project"
          ? resource.projectId
          : resource.kind === "section"
            ? resource.sectionId
            : resource.threadId;
      if (token !== "@" + resource.kind + ":" + target) return false;
    }
    offset = end;
  }
  return true;
}
