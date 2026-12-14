import { variableToken, variableTokenPattern } from "../../../core/variables";
import { glyph, tooltip, type VariableChoice } from "./variables";

export type Segment =
  | { kind: "text"; text: string; start: number }
  | { kind: "variable"; key: string; label: string; title: string; icon: string; start: number; end: number };
export function templateSegments(value: string, variables: readonly VariableChoice[]): Segment[] {
  const byKey = new Map(variables.map((variable) => [variable.key, variable]));
  const segments: Segment[] = [];
  let index = 0;
  const text = (end: number) => {
    if (end <= index) return;
    const last = segments.at(-1);
    if (last?.kind === "text") last.text += value.slice(index, end);
    else segments.push({ kind: "text", text: value.slice(index, end), start: index });
  };
  for (const match of value.matchAll(variableTokenPattern)) {
    const key = match[1] ?? "";
    const variable = byKey.get(key);

    text(match.index);
    const end = match.index + match[0].length;
    segments.push({
      kind: "variable",
      key,
      label: variable?.label ?? variableToken(key),
      title: variable ? tooltip(variable) : "Unavailable variable " + key,
      icon: glyph[variable?.type ?? "Invalid"],
      start: match.index,
      end,
    });
    index = end;
  }
  text(value.length);
  return segments;
}
