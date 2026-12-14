import { z } from "zod";

/** Discriminated unions require at least one option. */
export function variants<T extends z.core.$ZodTypeDiscriminable>(schemas: T[]) {
  const [first, ...rest] = schemas;
  if (!first) throw new Error("missing_source");
  return z.discriminatedUnion("type", [first, ...rest]);
}

/**
 * An opaque identifier. It is never trimmed or rewritten, so it always round-trips exactly to the
 * system that issued it. Input with surrounding whitespace is a different identifier, not a typo to fix.
 */
export const id = z.string().min(1).max(256);

/** Matches text without control or format characters, which can hide or reorder what a person reads. */
export const printable = /^[^\p{Cc}\p{Cf}]*$/u;

/** Trimmed, single-line text a person entered, without control or format characters. */
export function label(max: number) {
  return z.string().trim().min(1).max(max).regex(printable);
}

/** Replace control and format characters with spaces. */
export function withoutControls(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, " ");
}

/** UTC ISO 8601 instant. */
export const timestamp = z.iso.datetime();

export const projectScope = z.strictObject({ projectId: id });

/**
 * Opaque page position. The largest cursors are management pages, which encode a 64-character query
 * hash and a trigger name, and Tasks search cursors, which pass through unchanged. Reader cursors are
 * shorter. One bound keeps every surface consistent and still limits input size.
 */
export const cursor = z.string().min(1).max(2048);

/** A positive decimal ID without leading zeros, as GitHub issues them. */
export const positiveId = z.string().regex(/^[1-9][0-9]{0,31}$/);

/** A decimal ID of up to 32 digits, as Sentry issues them. */
export const decimalId = z.string().regex(/^[0-9]{1,32}$/);

/** GitHub owner and repository name, for example `get-bb/bb`. Never a URL, path or credential. */
export const repositoryName = z
  .string()
  .max(140)
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.\.?$)[\w.-]{1,100}$/);
