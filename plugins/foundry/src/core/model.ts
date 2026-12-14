import { z } from "zod";
import { id, label, variants } from "./schema";
import { eventSchema, sources } from "./sources";

export const triggerName = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const displayName = label(64);

export function internalName(label: string) {
  const slug = label
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (/^[a-z]/.test(slug) ? slug : "trigger-" + slug).slice(0, 64).replace(/-+$/, "");
}

export const revision = z.int().positive();

export const webhookId = z.uuidv4();
const triggerBase = {
  webhookId: webhookId.optional(),
  id,
  projectId: id,
  name: triggerName,
  displayName: displayName.optional(),
  revision,
  enabled: z.boolean(),
  archived: z.literal(true).optional(),
};
export const triggerSchema = variants(sources.map((s) => s.triggerSchema(triggerBase)));
export type Trigger = z.infer<typeof triggerSchema>;

export const firingSchema = z.strictObject({ id, triggerId: id, revision, event: eventSchema });
export type Firing = z.infer<typeof firingSchema>;
