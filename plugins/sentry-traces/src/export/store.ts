/**
 * Storage for the export: per-thread state, retries, provider traces, workflow
 * runs and stats. Shared records are changed one at a time under a lock, and
 * every other entry is stored under a key of its own.
 */
import type { OtlpSpan } from "../core/otlp";
import { queue } from "../core/queue";
import { INCLUDED_SINCE_KEY, SENDING_SINCE_KEY, STATS_KEY } from "./constants";
import { type ExportContext, type Stats, type ThreadState } from "./types";
import { readEntries } from "../storage";
import type { SendResult } from "../sentry";

export function kv(ctx: ExportContext) {
  return ctx.bb.storage.kv;
}

/** Checkpoints Sentry accepted that storage could not save yet, local to an exporter. */
const pendingProgress = new WeakMap<ExportContext, Map<string, ThreadState>>();

export async function saveThreadProgress(ctx: ExportContext, key: string, state: ThreadState): Promise<void> {
  try {
    await kv(ctx).set(key, state);
  } catch (cause) {
    const pending = pendingProgress.get(ctx) ?? new Map<string, ThreadState>();
    pending.set(key, state);
    pendingProgress.set(ctx, pending);
    throw cause;
  }
  pendingProgress.get(ctx)?.delete(key);
}

/** A retry must save the newer checkpoint before it can send again. */
export async function readThreadState(ctx: ExportContext, key: string): Promise<ThreadState | undefined> {
  const pending = pendingProgress.get(ctx)?.get(key);
  if (!pending) return kv(ctx).get<ThreadState>(key);
  await saveThreadProgress(ctx, key, pending);
  return pending;
}

export async function flushThreadProgress(ctx: ExportContext): Promise<void> {
  const pending = pendingProgress.get(ctx);
  if (!pending) return;
  await Promise.allSettled([...pending].map(([key, state]) => saveThreadProgress(ctx, key, state)));
}

export function forgetThreadProgress(ctx: ExportContext, key: string): void {
  pendingProgress.get(ctx)?.delete(key);
}

/** When sending last became possible after it was not, or null if it never did while loaded. */
async function sendingSince(ctx: ExportContext): Promise<number | null> {
  return (await kv(ctx).get<number>(SENDING_SINCE_KEY)) ?? null;
}

/**
 * When sending last became possible for this thread: as `sendingSince`, or
 * later for a thread whose project was not sent until a project was taken off
 * that list.
 */
export async function threadSendingSince(ctx: ExportContext, state: ThreadState | undefined): Promise<number | null> {
  const since = await sendingSince(ctx);
  if (!state?.excluded) return since;
  const included = (await kv(ctx).get<number>(INCLUDED_SINCE_KEY)) ?? null;
  return included === null ? since : Math.max(since ?? included, included);
}

/**
 * Whether a thread's state is from before sending was last turned on. It then
 * says nothing about what Sentry has: the turns of the gap were never sent,
 * and are not owed, and the token total it noted is from before the gap.
 */
export function fromBeforeGap(state: ThreadState, since: number | null): boolean {
  return since !== null && state.updatedAt < since;
}

/** Changes a shared storage record in place; `change` returns false to leave it as it was. */
function mutate<T>(
  ctx: ExportContext,
  key: string,
  empty: () => T,
  change: (value: T) => boolean | void,
): Promise<void> {
  return queue(ctx.locks, key, async () => {
    const value = (await kv(ctx).get<T>(key)) ?? empty();
    if (change(value) !== false) await kv(ctx).set(key, value);
  });
}

/**
 * Keeps at most `max` entries under `prefix`, dropping those that sort first
 * by `dropFirst`. `dropped` is told of each, to drop what goes with it.
 */
export async function trim<T>(
  ctx: ExportContext,
  prefix: string,
  max: number,
  dropFirst: (a: T, b: T) => number,
  dropped: (entry: T, id: string) => Promise<void> = async () => undefined,
): Promise<void> {
  const keys = await kv(ctx).list(prefix);
  if (keys.length <= max) return;
  const all = [...(await readEntries<T>(kv(ctx), prefix, keys))].sort(([, a], [, b]) => dropFirst(a, b));
  for (const [id, entry] of all.slice(0, Math.max(0, all.length - max))) {
    await dropped(entry, id);
    await kv(ctx).delete(prefix + id);
  }
}

export function emptyStats(): Stats {
  return {
    turnsSent: 0,
    spansSent: 0,
    spansDropped: 0,
    textWithheld: 0,
    tracesSent: 0,
    workflowsSent: 0,
    modelsWithheld: 0,
    failures: 0,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
  };
}

export async function recordSuccess(
  ctx: ExportContext,
  sent: {
    turns: number;
    spans: number;
    traces?: number;
    workflows?: number;
    modelsWithheld?: number;
    textWithheld?: number;
  },
): Promise<void> {
  await mutate<Stats>(ctx, STATS_KEY, emptyStats, (stats) => {
    stats.turnsSent += sent.turns;
    stats.spansSent += sent.spans;
    stats.textWithheld += sent.textWithheld ?? 0;
    stats.tracesSent += sent.traces ?? 0;
    stats.workflowsSent += sent.workflows ?? 0;
    stats.modelsWithheld += sent.modelsWithheld ?? 0;
    stats.lastSuccessAt = ctx.now();
  });
}

/**
 * The spans a send is known to have had accepted: all of them, the first ones
 * after a failure that can be retried, and none after a partial success,
 * which says how many were refused but not which.
 */
export function acceptedSpans(spans: OtlpSpan[], result: SendResult): OtlpSpan[] {
  if (result.ok) return spans;
  return result.payloadRejected ? [] : spans.slice(0, result.spans);
}

export async function recordFailure(ctx: ExportContext, message: string, dropped = 0): Promise<void> {
  await mutate<Stats>(ctx, STATS_KEY, emptyStats, (stats) => {
    stats.failures += 1;
    stats.spansDropped += dropped;
    stats.lastFailureAt = ctx.now();
    stats.lastError = message.slice(0, 300);
  });
}
