import type { Entry, Result } from "../shared/contract";
import { ancestors, inside, parent } from "../shared/paths";

export type Row = Entry & { depth: number; parts: string[] };
export function flatten(entries: Entry[], expanded: Set<string>, editingParent?: string, compact = true) {
  const children = new Map<string, Entry[]>();
  for (const e of entries) {
    const dir = parent(e.path);
    if (!children.has(dir)) children.set(dir, []);
    children.get(dir)!.push(e);
  }
  const rows: Row[] = [];
  function visit(dir: string, depth: number) {
    for (let e of children.get(dir) ?? []) {
      const parts = [e.path];
      while (compact && e.folder && editingParent !== e.path) {
        const next = children.get(e.path);
        if (next?.length !== 1 || !next[0]?.folder) break;
        e = next[0];
        parts.push(e.path);
      }
      rows.push({ ...e, depth, parts });
      if (e.folder && expanded.has(e.path)) visit(e.path, depth + 1);
    }
  }
  visit("", 0);
  return rows;
}
// A read reconciles selection and renders the same rows. Reuse that traversal
// unless the user has since expanded a folder or needs an uncompressed editor.
export function treeSnapshot<T extends Result>(data: T, expanded: Set<string>) {
  const rows = flatten(data.entries, expanded, undefined, data.compact);
  function rowsFor(current: Set<string>, editingParent?: string) {
    return current === expanded && !editingParent ? rows : flatten(data.entries, current, editingParent, data.compact);
  }
  return { data, rowsFor };
}

export function selectRange(rows: Row[], anchor: string, to: string) {
  const a = rows.findIndex((r) => r.parts.includes(anchor)),
    b = rows.findIndex((r) => r.parts.includes(to));
  if (a < 0 || b < 0) return [to];
  return rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.path);
}
export function remap(path: string, from: string, to: string) {
  return inside(path, from) ? to + path.slice(from.length) : path;
}

export type Selection = { focus: string; anchor: string; selected: string[] };

// A compact row can highlight several directories. Preserve a bulk selection
// only when it targets this exact segment and no other segment of the row.
export function actionSelection({ selected, anchor }: Selection, row: Row, path: string): Selection {
  if (selected.includes(path) && !row.parts.some((part) => part !== path && selected.includes(part))) {
    return { focus: path, anchor, selected };
  }
  return { focus: path, anchor: path, selected: [path] };
}

export function select(rows: Row[], state: Selection, path: string, shift = false, multiple = false): Selection {
  const anchor = shift ? state.anchor || state.focus : path;
  if (shift) {
    const range = selectRange(rows, anchor, path);
    return {
      focus: path,
      anchor,
      selected: multiple ? [...new Set([...state.selected, ...range])] : range,
    };
  }
  const selected = multiple
    ? state.selected.includes(path)
      ? state.selected.filter((p) => p !== path)
      : [...state.selected, path]
    : [path];
  return { focus: path, anchor, selected };
}

export function reconcile<T extends Selection>(state: T, rows: Row[]): T {
  const visible = new Set(rows.flatMap((r) => r.parts));
  const selected = state.selected.filter((p) => visible.has(p));
  if (!state.focus || visible.has(state.focus)) {
    if (selected.length === state.selected.length && (!state.anchor || visible.has(state.anchor))) return state;
    return {
      ...state,
      selected,
      anchor: visible.has(state.anchor) ? state.anchor : state.focus,
    };
  }
  const focus = selected[0] ?? ancestors(state.focus).find((p) => visible.has(p)) ?? rows[0]?.path ?? "";
  return { ...state, focus, anchor: focus, selected };
}
type Folder = Pick<Result, "root" | "separator">;
/** The absolute path on the checkout's machine, in its separators. */
export function hostPath({ root, separator }: Folder, path: string) {
  return (root.endsWith(separator) ? root : root + separator) + path.replaceAll("/", separator);
}
export function clipboardPaths(folder: Folder, paths: string[], absolute: boolean) {
  return paths.map((path) => (absolute ? hostPath(folder, path) : path.replaceAll("/", folder.separator))).join("\n");
}
