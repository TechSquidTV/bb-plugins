import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { useLayoutEffect, useRef, useState } from "react";

/**
 * The SDK unmounts the panel during a settings visit. An open form registers how to keep its
 * draft, and every route to Settings keeps it first. The draft lives in this window only,
 * keyed by its destination, and the form takes it back when it mounts again.
 */
type Draft = { projectId: string };
type Key = readonly (string | number | false | undefined)[];

// Held in the module, not the query cache: a kept draft has no observer, so the cache would collect it
// after its idle time and a long settings visit would lose the form.
const stores: { values: () => Iterable<Draft>; clear: () => void }[] = [];
const slot = (key: Key) => JSON.stringify(key.map((part) => part ?? null));
let keep: (() => void) | undefined;

/** Opens the native settings page after keeping any open form's draft. */
export function useOpenSettings() {
  const navigate = useBbNavigate();
  return () => {
    keep?.();
    navigate.experimental_toSettings();
  };
}

/** Keeps the open form's draft as a settings visit would. */
export function keepDraft() {
  keep?.();
}

/** The handoff for one kind of form, which fixes the shape of the drafts it keeps. */
export function draftHandoff<T extends Draft>() {
  const kept = new Map<string, T>();
  stores.push(kept);
  return {
    /** Registers the latest draft of a mounted form. Only the most recently mounted form is kept. */
    useDraftHandoff(key: Key, draft: () => T | undefined) {
      const latest = useRef({ key, draft });
      useLayoutEffect(() => {
        latest.current = { key, draft };
      });
      useLayoutEffect(() => {
        const own = () => {
          const { key: current, draft: read } = latest.current;
          const value = read();
          if (value) kept.set(slot(current), value);
        };
        keep = own;
        return () => {
          if (keep === own) keep = undefined;
        };
      }, []);
    },
    /** The draft kept for this destination when the form first renders. Mounting clears every kept draft, so it is restored once. */
    useKeptDraft(key: Key): T | undefined {
      const [draft] = useState(() => kept.get(slot(key)));
      useLayoutEffect(() => {
        for (const store of stores) store.clear();
      }, []);
      return draft;
    },
  };
}

/** The project of a kept draft, so Settings opens on the project the form was using. */
export function draftProject(): string | undefined {
  for (const store of stores) for (const draft of store.values()) return draft.projectId;
  return undefined;
}
