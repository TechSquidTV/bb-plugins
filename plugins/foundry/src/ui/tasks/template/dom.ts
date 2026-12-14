import { variableToken } from "../../../core/variables";
import type { Segment } from "./segments";

/** A selection as offsets into the template text. */
export type Selected = { start: number; end: number };

const ELEMENT = 1;
const TEXT = 3;

const isElement = (node: Node): node is HTMLElement => node.nodeType === ELEMENT;
const isText = (node: Node): node is Text => node.nodeType === TEXT;

export function serialize(parent: Node): string {
  let out = "";
  const children = [...parent.childNodes];
  children.forEach((child, index) => {
    if (isText(child)) out += child.data.replaceAll(" ", " ");
    else if (isElement(child)) {
      const key = child.dataset["variable"];
      if (key) out += variableToken(key);
      // A trailing break only gives an empty last line a height.
      else if (child.tagName === "BR") {
        if (index < children.length - 1) out += "\n";
      } else {
        if (/^(DIV|P)$/.test(child.tagName) && out && !out.endsWith("\n")) out += "\n";
        out += serialize(child);
      }
    }
  });
  return out;
}

function chipFor(document: Document, key: string, label: string, title: string, icon: string) {
  const chip = document.createElement("span");
  chip.className = "trg-template-chip";
  chip.contentEditable = "false";
  chip.dataset["variable"] = key;
  chip.dataset["icon"] = icon;
  chip.title = title;
  chip.textContent = label;
  return chip;
}

export function desiredShape(segments: Segment[], multiline: boolean) {
  const shape = segments.map((segment) => (segment.kind === "text" ? "t" + segment.text : "v" + segment.title));
  const last = segments.at(-1);
  if (multiline && last?.kind === "text" && last.text.endsWith("\n")) shape.push("b");
  return shape.join("\u0000");
}

export function currentShape(root: HTMLElement) {
  const shape: string[] = [];
  for (const child of root.childNodes) {
    if (isText(child)) {
      if (child.data) shape.push("t" + child.data);
    } else if (isElement(child) && child.dataset["variable"]) shape.push("v" + child.title);
    else if (isElement(child) && child.dataset["end"] !== undefined) shape.push("b");
    else shape.push("x");
  }
  return shape.join("\u0000");
}

/** Rebuild the field from text nodes and chips. Never parses HTML. */
export function renderSegments(root: HTMLElement, segments: Segment[], multiline: boolean) {
  const document = root.ownerDocument;
  const nodes: Node[] = segments.map((segment) =>
    segment.kind === "text"
      ? document.createTextNode(segment.text)
      : chipFor(document, segment.key, segment.label, segment.title, segment.icon),
  );
  const last = segments.at(-1);
  if (multiline && last?.kind === "text" && last.text.endsWith("\n")) {
    const end = document.createElement("br");
    end.dataset["end"] = "";
    nodes.push(end);
  }
  root.replaceChildren(...nodes);
}

function offsetOf(root: HTMLElement, container: Node, offset: number) {
  const range = root.ownerDocument.createRange();
  range.setStart(root, 0);
  range.setEnd(container, offset);
  return serialize(range.cloneContents()).length;
}

export function selectionIn(root: HTMLElement): Selected | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  return {
    start: offsetOf(root, range.startContainer, range.startOffset),
    end: offsetOf(root, range.endContainer, range.endOffset),
  };
}

export function placeCaret(root: HTMLElement, caret: number) {
  const selection = root.ownerDocument.getSelection();
  if (!selection) return;
  const range = root.ownerDocument.createRange();
  const children = [...root.childNodes];
  let consumed = 0;
  let placed = false;
  for (const [index, child] of children.entries()) {
    if (isText(child)) {
      if (caret <= consumed + child.data.length) {
        range.setStart(child, caret - consumed);
        placed = true;
        break;
      }
      consumed += child.data.length;
    } else if (isElement(child) && child.dataset["variable"]) {
      const length = variableToken(child.dataset["variable"]).length;
      if (caret <= consumed) {
        range.setStart(root, index);
        placed = true;
        break;
      }
      // A caret can never sit inside a chip.
      if (caret < consumed + length) {
        range.setStart(root, index + 1);
        placed = true;
        break;
      }
      consumed += length;
    }
  }
  if (!placed) {
    const last = children.at(-1);
    range.setStart(
      root,
      last && isElement(last) && last.dataset["end"] !== undefined ? children.length - 1 : children.length,
    );
  }
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}
