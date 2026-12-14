import { useMemo, useRef } from "react";

type Entry = { value: string; caret: number; at: number; typing: boolean };
type Log = { entries: Entry[]; index: number };

const historyLimit = 100;
const typingWindow = 1_000;
const start = (value: string): Log => ({ entries: [{ value, caret: value.length, at: 0, typing: false }], index: 0 });

/**
 * Undo history for one template field. Typed edits within a second of the
 * previous typed edit merge into one step; other edits each add a step.
 */
export function useHistory(initial: string) {
  const log = useRef(start(initial));
  return useMemo(
    () => ({
      /** Start over from a value set outside the field. */
      reset(value: string) {
        log.current = start(value);
      },
      record(value: string, caret: number, typing: boolean) {
        const current = log.current;
        const now = Date.now();
        const top = current.entries[current.index];
        if (typing && top?.typing && current.index > 0 && now - top.at < typingWindow)
          current.entries[current.index] = { value, caret, at: now, typing };
        else {
          current.entries = [...current.entries.slice(0, current.index + 1), { value, caret, at: now, typing }].slice(
            -historyLimit,
          );
          current.index = current.entries.length - 1;
        }
      },
      /** Moves one step back or forward and returns that entry, or undefined at either end. */
      step(step: -1 | 1): Entry | undefined {
        const current = log.current;
        const entry = current.entries[current.index + step];
        if (entry) current.index += step;
        return entry;
      },
    }),
    [],
  );
}
