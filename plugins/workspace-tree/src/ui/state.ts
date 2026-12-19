import type { experimental_usePanelTabs } from "@get-bb/plugin-sdk/app";
import type { Scope } from "../shared/contract";
import { validPath, ancestors, MAX_PATHS } from "../shared/paths";
import { type Selection } from "./tree";
export type Clip = { kind: "copy" | "move"; sources: string[] };
export type View = Selection & {
  expanded: Set<string>;
  clip?: Clip | undefined;
  active?: string;
  scroll: number;
};
export const views = new Map<string, View>();
// A thread keeps its view per checkout. The New thread screen keeps one per project.
export const keyFor = (scope: Scope) =>
  JSON.stringify(scope.kind === "thread" ? [scope.threadId, scope.environmentId] : [scope.kind, scope.projectId]);
export const initial = (): View => ({
  expanded: new Set(),
  selected: [],
  focus: "",
  anchor: "",
  scroll: 0,
});
type Detail = ReturnType<typeof experimental_usePanelTabs>["tabs"][number]["detail"];
export function filePath(detail: Detail | undefined, environmentId?: string) {
  if (detail?.kind === "file") return detail.path;
  if (detail?.kind !== "plugin" || !detail.tab.id.startsWith("file-opener:")) return;
  const params = detail.params;
  if (!params || typeof params !== "object" || !("source" in params) || !("path" in params)) return;
  const { source, path } = params;
  if (
    source &&
    typeof source === "object" &&
    "kind" in source &&
    "environmentId" in source &&
    source["kind"] === "workspace" &&
    source["environmentId"] === environmentId &&
    typeof path === "string"
  )
    return path;
}
// A mounted Explorer owns its view; reveals reach it here instead of through storage.
const revealers = new Map<string, Set<(path: string) => void>>();
export function onReveal(key: string, listener: (path: string) => void) {
  const set = revealers.get(key) ?? new Set();
  revealers.set(key, set.add(listener));
  return () => {
    set.delete(listener);
    if (!set.size) revealers.delete(key);
  };
}
export function revealPath(key: string, path: string) {
  const listeners = revealers.get(key);
  if (listeners) for (const listener of listeners) listener(path);
  else saveView(key, { ...reveal(loadView(key), path), scroll: 0 });
}
export function reveal(view: View, path: string): View {
  return {
    ...view,
    active: path,
    focus: path,
    anchor: path,
    selected: [path],
    expanded: new Set([...view.expanded, ...ancestors(path)]),
  };
}

export const themes = ["Seti", "Material", "BB"] as const;
export type Theme = (typeof themes)[number];
export function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Restricted or full browser storage. Keep the session view. */
  }
}
export function restore(text: string | null): View {
  const view = initial();
  if (!text) return view;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object") return view;
    const list = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.filter((p): p is string => typeof p === "string" && validPath(p)).slice(0, MAX_PATHS)
        : [];
    if ("expanded" in parsed) view.expanded = new Set(list(parsed.expanded));
    if ("selected" in parsed) view.selected = list(parsed.selected);
    for (const key of ["focus", "anchor", "active"] as const) {
      if (key in parsed) {
        const path: unknown = Reflect.get(parsed, key);
        if (typeof path === "string" && validPath(path)) view[key] = path;
      }
    }
    if ("scroll" in parsed && typeof parsed.scroll === "number" && Number.isFinite(parsed.scroll) && parsed.scroll >= 0)
      view.scroll = parsed.scroll;
  } catch {
    /* Ignore corrupted state. */
  }
  return view;
}
export function loadView(key: string) {
  return views.get(key) ?? restore(stored(key));
}
export function saveView(key: string, view: View) {
  views.set(key, view);
  const { selected, expanded, focus, anchor, active, scroll } = view;
  store(
    key,
    JSON.stringify({
      selected,
      expanded: [...expanded],
      focus,
      anchor,
      active,
      scroll,
    }),
  );
}
