import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { cursorExpired, readerContract, readerMethods, recoveryCursors, foundryPluginId } from "./contract";

export class CursorExpiredError extends Error {
  readonly code = cursorExpired;

  constructor(
    readonly recovery: z.infer<typeof recoveryCursors>,
    cause: Error,
  ) {
    super(cursorExpired, { cause });
    this.name = "CursorExpiredError";
  }
}

const expiryEnvelope = z.object({
  error: z.object({
    code: z.literal("conflict"),
    message: z.literal(cursorExpired),
    issues: z.array(z.object({ path: z.tuple([z.string()]), message: z.string() })),
  }),
});

type Methods = typeof readerContract;

/** Typed reader for another plugin. Pass the plugin's own bb. */
export function createFoundryClient(bb: Pick<BbPluginApi, "sdk">) {
  const { describe, subscriptions, read } = readerMethods;
  return {
    describe: (input: z.input<Methods[typeof describe]["input"]>) =>
      bb.sdk.plugins.callRpc({
        pluginId: foundryPluginId,
        method: describe,
        input,
        outputSchema: readerContract[describe].output,
      }),
    subscriptions: (input: z.input<Methods[typeof subscriptions]["input"]>) =>
      bb.sdk.plugins.callRpc({
        pluginId: foundryPluginId,
        method: subscriptions,
        input,
        outputSchema: readerContract[subscriptions].output,
      }),
    async read({ subscriptionId, cursor, limit }: z.input<Methods[typeof read]["input"]>) {
      try {
        return await bb.sdk.plugins.callRpc({
          pluginId: foundryPluginId,
          method: read,
          outputSchema: readerContract[read].output,
          input: { subscriptionId, cursor, ...(limit === undefined ? {} : { limit }) },
        });
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "conflict" && "body" in error) {
          const envelope = expiryEnvelope.safeParse(error.body);
          const recovery =
            envelope.success &&
            recoveryCursors.safeParse(
              Object.fromEntries(envelope.data.error.issues.map(({ path: [field], message }) => [field, message])),
            );
          if (recovery && recovery.success) throw new CursorExpiredError(recovery.data, error);
        }
        throw error;
      }
    },
  };
}
