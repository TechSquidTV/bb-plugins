import type { PluginRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { firingSchema, revision } from "./core/model";
import { cursor, id, projectScope } from "./core/schema";
import { eventType } from "./core/sources";
import { sourceDescription } from "./core/variables";
import { maxPageItems, subscriptionState } from "./core/views";

export const foundryPluginId = "foundry";
export const readerMethods = {
  describe: "foundry.describe",
  subscriptions: "foundry.subscriptions",
  read: "foundry.read",
} as const;

export const maxPageBytes = 64 * 1024;

const readerSubscription = z.strictObject({
  subscriptionId: id,
  triggerId: id,
  type: eventType,
  revision,
  state: subscriptionState,
  initialCursor: cursor,
});

export const cursorExpired = "cursor_expired";
export const recoveryCursors = z.strictObject({ oldestCursor: cursor, tailCursor: cursor });

export const readerContract = {
  [readerMethods.describe]: {
    experimental_description: "Describe every event type, its condition fields and a sample.",
    input: projectScope,
    output: z.strictObject({ eventTypes: z.array(sourceDescription) }),
  },
  [readerMethods.subscriptions]: {
    experimental_description: "List the calling plugin's subscriptions in a project.",
    input: projectScope,
    output: z.strictObject({ subscriptions: z.array(readerSubscription) }),
  },
  [readerMethods.read]: {
    experimental_description:
      "Read a page of firings. A cursor_expired conflict includes oldestCursor and tailCursor recovery issues.",
    input: z.strictObject({ subscriptionId: id, cursor, limit: z.int().min(1).max(maxPageItems).optional() }),
    output: z.strictObject({
      firings: z.array(firingSchema).max(maxPageItems),
      nextCursor: cursor,
      hasMore: z.boolean(),
    }),
  },
} satisfies PluginRpcContract;
