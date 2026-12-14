import { ancestors } from "../shared/paths";
import { type Row } from "./tree";
export const rowHeight = 24;
export function layout(rows: Row[]) {
  const positions = new Map<string, number>();
  rows.forEach((r, i) => {
    for (const p of r.parts) positions.set(p, i);
  });
  return positions;
}
// Render the visible interval, a small overscan, and any active editor.
// Keep the focused node mounted so aria-activedescendant stays valid.
export function windowRows(
  rows: Row[],
  positions: Map<string, number>,
  top: number,
  height: number,
  focus: number,
  editing: number | undefined,
) {
  const first = Math.max(0, Math.floor(top / rowHeight));
  const last = Math.min(rows.length, first + Math.ceil(height / rowHeight) + 6);
  const indices = new Set<number>();
  for (let i = Math.max(0, first - 6); i < last; i++) indices.add(i);
  if (focus >= 0) indices.add(focus);
  if (editing !== undefined && editing >= 0) indices.add(editing);
  const sticky: number[] = [];
  const max = Math.min(4, Math.floor(height / rowHeight / 3));
  if (editing === undefined && max) {
    for (let slot = 0; slot < max; slot++) {
      const row = rows[first + slot];
      if (!row) break;
      const ancestor = ancestors(row.parts[0]!)
        .reverse()
        .map((p) => positions.get(p))
        .find((i) => i !== undefined && i < first + slot && !sticky.includes(i));
      if (ancestor === undefined) break;
      sticky.push(ancestor);
    }
  }
  return { indices: [...indices].sort((a, b) => a - b), sticky };
}
