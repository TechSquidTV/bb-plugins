import type { Result } from "./contract";

// This module is also loaded in the browser. Keep the server SDK out of it.
export const TREE_CHANGED = "tree-changed";

export function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

export function emptyResult(root = "", separator: Result["separator"] = "/"): Result {
  return {
    entries: [],
    root,
    separator,
    compact: true,
    watching: false,
    badges: {},
    warning: "",
    changed: [],
    conflicts: [],
  };
}
