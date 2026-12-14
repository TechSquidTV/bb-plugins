import { createHash } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { unavailable } from "../factory/store";

const result = z.object({
  outcome: z.literal("available"),
  diff: z.object({ diff: z.string().min(1).max(65536), truncated: z.literal(false), shortstat: z.string() }),
});

/** Read only the originating project thread's own working tree. Never cache the patch. */
export async function snapshot(bb: BbPluginApi, projectId: string, threadId: string) {
  const thread = await bb.sdk.threads.get({ threadId });
  if (thread.projectId !== projectId || !thread.environmentId || thread.archivedAt || thread.deletedAt) unavailable();
  const { diff } = await bb.sdk.plugins.callRpc({
    pluginId: "bb--git",
    method: "diff",
    input: { environmentId: thread.environmentId, target: { type: "uncommitted" }, maxDiffBytes: 65536 },
    outputSchema: result,
  });
  if (/^Binary files |^GIT binary patch/m.test(diff.diff)) unavailable();
  return {
    digest: createHash("sha256").update(thread.environmentId).update("\0").update(diff.diff).digest("hex"),
    patch: diff.diff,
    summary: diff.shortstat,
  };
}
