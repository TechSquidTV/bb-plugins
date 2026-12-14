import { z } from "zod";
import { id as identifier } from "./schema";

export const permissionMode = z.enum(["accept-edits", "auto", "full"]);

/** A Tasks delegation preset as Foundry shows and pins it. Instructions stay in Tasks; the fingerprint covers them. */
export const presetSchema = z.strictObject({
  id: identifier,
  name: z.string().max(256),
  providerId: identifier,
  modelId: identifier,
  reasoningLevel: identifier,
  serviceTier: identifier.nullable(),
  permissionMode,
  environmentKind: z.enum(["project-default", "new-worktree"]),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
});

export type Preset = z.infer<typeof presetSchema>;
