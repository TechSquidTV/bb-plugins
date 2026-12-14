// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef, useState, type Ref } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { TemplateVariable } from "../src/core/variables";
import { TemplateInput, type TemplateInputHandle } from "../src/ui/tasks/template/template-input";
import { VariableMenu } from "../src/ui/tasks/template/variable-menu";
import { templateSegments } from "../src/ui/tasks/template/segments";

const variables: TemplateVariable[] = [
  { key: "issue.number", label: "Issue number", group: "outputs", type: "Number" },
  { key: "triggerName", label: "Trigger name", group: "trigger", type: "String" },
  { key: "date", label: "Event date", group: "formatted", type: "String" },
];

function Field({
  initial,
  multiline = false,
  maxLength,
  onChange = () => {},
  handle,
}: {
  initial: string;
  multiline?: boolean;
  maxLength?: number;
  onChange?: (value: string) => void;
  handle?: Ref<TemplateInputHandle>;
}) {
  const [value, setValue] = useState(initial);
  return (
    <TemplateInput
      ref={handle}
      label="Template"
      value={value}
      variables={variables}
      multiline={multiline}
      maxLength={maxLength}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

const box = () => screen.getByRole("textbox", { name: "Template" });
const chips = () => [...box().querySelectorAll<HTMLElement>("[data-variable]")];

function caret(node: Node, offset: number) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function caretOffsetText() {
  const selection = document.getSelection();
  const range = selection?.getRangeAt(0);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

afterEach(cleanup);

it("identifies unavailable chips and preserves token offsets", () => {
  expect(templateSegments("Fix {{issue.number}} for {{unknown}}{{date}}", variables)).toEqual([
    { kind: "text", text: "Fix ", start: 0 },
    {
      kind: "variable",
      key: "issue.number",
      label: "Issue number",
      icon: "#",
      title: "{{issue.number}}\nNumber",
      start: 4,
      end: 20,
    },
    { kind: "text", text: " for ", start: 20 },
    {
      kind: "variable",
      key: "unknown",
      label: "{{unknown}}",
      icon: "!",
      title: "Unavailable variable unknown",
      start: 25,
      end: 36,
    },
    { kind: "variable", key: "date", label: "Event date", icon: "T", title: "{{date}}\nString", start: 36, end: 44 },
  ]);
});

it("renders chips from text nodes only, so markup in a template is never interpreted", () => {
  render(<Field initial={'<img src=x onerror="alert(1)"> {{issue.number}} <b>{{nope}}</b>'} />);
  const field = box();
  expect(field.querySelector("img, b")).toBeNull();
  expect(chips().map((chip) => [chip.dataset["variable"], chip.textContent, chip.contentEditable])).toEqual([
    ["issue.number", "Issue number", "false"],
    ["nope", "{{nope}}", "false"],
  ]);
  expect(field.textContent).toBe('<img src=x onerror="alert(1)"> Issue number <b>{{nope}}</b>');
  expect(field.getAttribute("aria-multiline")).toBe("false");
});

it("serializes typed text around chips and turns a typed known token into a chip", () => {
  const onChange = vi.fn<(value: string) => void>();
  render(<Field initial="Fix {{issue.number}}" onChange={onChange} />);
  const field = box();
  field.focus();
  const tail = document.createTextNode(" now {{date}}");
  field.append(tail);
  caret(tail, tail.data.length);
  fireEvent.input(field);
  expect(onChange).toHaveBeenLastCalledWith("Fix {{issue.number}} now {{date}}");
  expect(chips().map((chip) => chip.dataset["variable"])).toEqual(["issue.number", "date"]);
  // The caret is restored after the rebuilt chip, not reset to the start.
  const position = caretOffsetText();
  expect(position?.node).toBe(field);
  expect(position?.offset).toBe(field.childNodes.length);
});

it("deletes a chip as one unit with Backspace and Delete", () => {
  const onChange = vi.fn<(value: string) => void>();
  render(<Field initial="A {{issue.number}} B" onChange={onChange} />);
  const field = box();
  field.focus();
  const after = field.childNodes[2];
  if (!after) throw new Error("missing text");
  caret(after, 0);
  fireEvent.keyDown(field, { key: "Backspace" });
  expect(onChange).toHaveBeenLastCalledWith("A  B");
  expect(chips()).toHaveLength(0);

  cleanup();
  render(<Field initial="A {{date}}" onChange={onChange} />);
  const second = box();
  second.focus();
  const before = second.firstChild;
  if (!before) throw new Error("missing text");
  caret(before, 2);
  fireEvent.keyDown(second, { key: "Delete" });
  expect(onChange).toHaveBeenLastCalledWith("A ");
});

it("pastes plain text only, keeps a single line, and respects the length limit", () => {
  const onChange = vi.fn<(value: string) => void>();
  render(<Field initial="Hi" maxLength={10} onChange={onChange} />);
  const field = box();
  field.focus();
  const text = field.firstChild;
  if (!text) throw new Error("missing text");
  caret(text, 2);
  const getData = vi.fn((format: string) => (format === "text/plain" ? " a\r\nb<i>xyz</i>" : "<script>bad()</script>"));
  fireEvent.paste(field, { clipboardData: { getData } });
  expect(getData).toHaveBeenCalledWith("text/plain");
  expect(onChange).toHaveBeenLastCalledWith("Hi a b<i>x");
  expect(field.querySelector("i, script")).toBeNull();

  fireEvent.keyDown(field, { key: "Enter" });
  expect(onChange).toHaveBeenCalledTimes(1);
});

it("inserts line breaks in a multiline field and undoes with the keyboard", () => {
  const onChange = vi.fn<(value: string) => void>();
  render(<Field initial="One" multiline onChange={onChange} />);
  const field = box();
  field.focus();
  const text = field.firstChild;
  if (!text) throw new Error("missing text");
  caret(text, 3);
  fireEvent.keyDown(field, { key: "Enter" });
  expect(onChange).toHaveBeenLastCalledWith("One\n");
  expect(field.lastElementChild?.tagName).toBe("BR");
  fireEvent.keyDown(field, { key: "z", ctrlKey: true });
  expect(onChange).toHaveBeenLastCalledWith("One");
  fireEvent.keyDown(field, { key: "z", ctrlKey: true, shiftKey: true });
  expect(onChange).toHaveBeenLastCalledWith("One\n");
});

it("copies the literal template text for a selection", () => {
  render(<Field initial="Fix {{issue.number}} now" />);
  const field = box();
  field.focus();
  const range = document.createRange();
  range.setStart(field, 0);
  range.setEnd(field, 2);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
  const setData = vi.fn();
  fireEvent.copy(field, { clipboardData: { setData } });
  expect(setData).toHaveBeenCalledWith("text/plain", "Fix {{issue.number}}");
});

it("inserts a variable at the caret saved before focus moved to the menu", () => {
  const onChange = vi.fn<(value: string) => void>();
  const handle = createRef<TemplateInputHandle>();
  render(
    <>
      <Field initial="Fix  soon" onChange={onChange} handle={handle} />
      <VariableMenu variables={variables} target="template" onInsert={(key) => handle.current?.insert(key)} />
    </>,
  );
  const field = box();
  field.focus();
  const text = field.firstChild;
  if (!text) throw new Error("missing text");
  caret(text, 4);
  const toggle = screen.getByRole("button", { name: "Insert variable" });
  expect(toggle.getAttribute("aria-haspopup")).toBe("listbox");
  fireEvent.blur(field);
  fireEvent.click(toggle);

  const search = screen.getByRole("combobox", { name: "Search variables to insert into template" });
  expect(document.activeElement).toBe(search);
  expect(screen.getAllByRole("option")).toHaveLength(3);
  fireEvent.change(search, { target: { value: "number" } });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Issue numberNumber{{issue.number}}",
  ]);
  fireEvent.change(search, { target: { value: "e" } });
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(search.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1]?.id);
  fireEvent.keyDown(search, { key: "ArrowUp" });
  fireEvent.keyDown(search, { key: "Enter" });

  expect(onChange).toHaveBeenLastCalledWith("Fix {{issue.number}} soon");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(field);
  expect(chips().map((chip) => chip.textContent)).toEqual(["Issue number"]);

  fireEvent.click(toggle);
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(toggle);
});

it("refuses a variable that would exceed the length limit", () => {
  const onChange = vi.fn<(value: string) => void>();
  const handle = createRef<TemplateInputHandle>();
  render(<Field initial="12345" maxLength={10} onChange={onChange} handle={handle} />);
  handle.current?.insert("date");
  expect(onChange).not.toHaveBeenCalled();
});
