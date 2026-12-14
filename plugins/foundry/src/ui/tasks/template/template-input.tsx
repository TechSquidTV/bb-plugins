import {
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
} from "react";
import { variableToken } from "../../../core/variables";
import { currentShape, desiredShape, placeCaret, renderSegments, selectionIn, serialize, type Selected } from "./dom";
import { templateSegments } from "./segments";
import { useHistory } from "./use-history";
import type { VariableChoice } from "./variables";
import "../tasks.css";

export type TemplateInputHandle = {
  /** Insert a variable at the caret, or at the last caret before the field lost focus. */
  insert: (key: string) => void;
  focus: () => void;
};

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** Keep whole characters that fit in the remaining room. */
function clip(text: string, room: number) {
  let kept = "";
  for (const { segment } of graphemes.segment(text)) {
    if (kept.length + segment.length > room) break;
    kept += segment;
  }
  return kept;
}

type TemplateInputProps = {
  ref?: Ref<TemplateInputHandle> | undefined;
  label: string;
  value: string;
  onChange: (value: string) => void;
  variables: readonly VariableChoice[];
  multiline?: boolean;
  maxLength?: number | undefined;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string | undefined;
  className?: string;
  onFocus?: () => void;
};

/**
 * Plain-text template field that shows known `{{variable}}` tokens as atomic chips.
 * The value is always the literal template text; chips are rendered from text nodes only.
 */
export function TemplateInput({
  ref,
  label,
  value,
  onChange,
  variables,
  multiline = false,
  maxLength,
  placeholder,
  disabled = false,
  invalid = false,
  describedBy,
  className = "",
  onFocus,
}: TemplateInputProps) {
  const root = useRef<HTMLDivElement>(null);
  const segments = useMemo(() => templateSegments(value, variables), [value, variables]);
  const caretAfter = useRef<number | null>(null);
  const saved = useRef<Selected | null>(null);
  const composing = useRef(false);
  const emitted = useRef(value);
  const history = useHistory(value);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element || composing.current) return;
    if (value !== emitted.current) {
      // A change from outside this field starts a new undo history.
      emitted.current = value;
      history.reset(value);
    }
    if (currentShape(element) !== desiredShape(segments, multiline)) renderSegments(element, segments, multiline);
    const caret = caretAfter.current;
    caretAfter.current = null;
    if (caret !== null && element.ownerDocument.activeElement === element)
      placeCaret(element, Math.min(caret, value.length));
  });

  function emit(next: string, caret: number, typing: boolean) {
    history.record(next, caret, typing);
    caretAfter.current = caret;
    emitted.current = next;
    onChange(next);
  }

  /** Restore the DOM to the current value when an edit is refused. */
  function revert(caret: number) {
    const element = root.current;
    if (!element) return;
    renderSegments(element, segments, multiline);
    placeCaret(element, Math.max(0, Math.min(caret, value.length)));
  }

  function selected(): Selected {
    const element = root.current;
    const live = element && element.ownerDocument.activeElement === element ? selectionIn(element) : null;
    return live ?? saved.current ?? { start: value.length, end: value.length };
  }

  function replace(range: Selected, text: string, typing = false) {
    const start = Math.max(0, Math.min(range.start, range.end, value.length));
    const end = Math.min(value.length, Math.max(range.start, range.end));
    const room = maxLength === undefined ? Infinity : maxLength - (value.length - (end - start));
    const kept = text.length <= room ? text : clip(text, Math.max(0, room));
    if (!kept && start === end) return;
    emit(value.slice(0, start) + kept + value.slice(end), start + kept.length, typing);
  }

  useImperativeHandle(ref, () => ({
    focus: () => root.current?.focus(),
    insert: (key) => {
      if (disabled) return;
      const range = selected();
      root.current?.focus();
      const token = variableToken(key);
      if (maxLength !== undefined && value.length - Math.abs(range.end - range.start) + token.length > maxLength) {
        caretAfter.current = range.end;
        return;
      }
      replace(range, token);
    },
  }));

  function undo(step: -1 | 1) {
    const entry = history.step(step);
    if (!entry) return;
    caretAfter.current = entry.caret;
    emitted.current = entry.value;
    onChange(entry.value);
  }

  function input() {
    const element = root.current;
    if (!element || composing.current) return;
    const next = serialize(element);
    const caret = selectionIn(element)?.end ?? next.length;
    if (!multiline && next.includes("\n")) {
      revert(caret - (next.length - value.length));
      return;
    }
    if (maxLength !== undefined && next.length > maxLength && next.length > value.length) {
      revert(caret - (next.length - value.length));
      return;
    }
    if (next === value) {
      if (currentShape(element) !== desiredShape(segments, multiline)) revert(caret);
      return;
    }
    emit(next, caret, true);
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled || event.nativeEvent.isComposing) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod && !event.altKey && (key === "z" || key === "y")) {
      event.preventDefault();
      undo(key === "y" || event.shiftKey ? 1 : -1);
      return;
    }
    if (mod && ["b", "i", "u"].includes(key)) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (multiline && !mod) replace(selected(), "\n");
      return;
    }
    if (event.key !== "Backspace" && event.key !== "Delete") return;
    const range = selected();
    if (range.start !== range.end || event.altKey || mod) return;
    // A chip is deleted as one unit.
    const chip = segments.find(
      (segment) =>
        segment.kind === "variable" &&
        (event.key === "Backspace" ? segment.end === range.start : segment.start === range.start),
    );
    if (chip?.kind !== "variable") return;
    event.preventDefault();
    replace({ start: chip.start, end: chip.end }, "");
  }

  function paste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    if (disabled) return;
    const text = event.clipboardData.getData("text/plain").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
    replace(selected(), multiline ? text : text.replaceAll("\n", " "));
  }

  function copy(event: ClipboardEvent<HTMLDivElement>, cut: boolean) {
    const range = selected();
    if (range.start === range.end) return;
    event.preventDefault();
    event.clipboardData.setData(
      "text/plain",
      value.slice(Math.min(range.start, range.end), Math.max(range.start, range.end)),
    );
    if (cut && !disabled) replace(range, "");
  }

  return (
    <div
      ref={root}
      className={`trg-template-input ${className}`}
      role="textbox"
      aria-label={label}
      aria-multiline={multiline}
      aria-disabled={disabled || undefined}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      aria-placeholder={placeholder}
      data-placeholder={placeholder}
      data-empty={value === "" || undefined}
      data-multiline={multiline || undefined}
      contentEditable={!disabled}
      tabIndex={disabled ? -1 : 0}
      spellCheck
      onFocus={onFocus}
      onBlur={() => {
        const element = root.current;
        if (element) saved.current = selectionIn(element) ?? saved.current;
      }}
      onInput={input}
      onKeyDown={keyDown}
      onPaste={paste}
      onCopy={(event) => copy(event, false)}
      onCut={(event) => copy(event, true)}
      onDrop={(event) => event.preventDefault()}
      onDragStart={(event) => event.preventDefault()}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
        input();
      }}
    />
  );
}
