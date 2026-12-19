import type { Result, Scope } from "./contract";

// This module is also loaded in the browser. Keep the server SDK out of it.
export const TREE_CHANGED = "tree-changed";

/** Explorers of one checkout share a watch, so the key leaves out the thread. */
export function watchKey(scope: Scope) {
  return scope.kind === "thread" ? "environment:" + scope.environmentId : "project:" + scope.projectId;
}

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
