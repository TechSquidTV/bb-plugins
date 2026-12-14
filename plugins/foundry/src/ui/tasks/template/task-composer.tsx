import { useComposer, type PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from "react";
import { variableToken } from "../../../core/variables";
import { Composer } from "../../bb";
import { editEnd, useComposerOptions } from "../../shared/composer-options";
import type { TemplateInputHandle } from "./template-input";
import { VariableChip } from "./template-text";
import { templateSegments } from "./segments";
import { matchesVariable, tooltip, type VariableChoice } from "./variables";

type Completion = { start: number; end: number; query: string };

function completion(previous: string, text: string): Completion | null {
  const end = editEnd(previous, text);
  const match = /\{\{([\w.]*)$/.exec(text.slice(0, end));
  if (!match) return null;
  return { start: match.index, end: text.startsWith("}}", end) ? end + 2 : end, query: match[1] ?? "" };
}

type Binding = {
  editor: RefObject<PluginComposerApi | null>;
  value: string;
  onEdit: (text: string, target: Completion | null) => void;
};

// This slot belongs to the embedded composer. Never read or write the active thread draft.
function Draft({ editor, value, onEdit }: Binding) {
  const api = useComposer();
  const { draft } = api;
  const last = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (api.scope.kind !== "threads" || api.scope.threadIds.length) return;
    editor.current = api;
    return () => {
      editor.current = null;
      last.current = null;
    };
  }, [api, editor]);
  useLayoutEffect(() => {
    if (editor.current !== api || api.scope.kind !== "threads" || api.scope.threadIds.length) return;
    if (value !== last.current) {
      last.current = value;
      api.replace({ text: value, mentions: [], attachments: [] });
      return;
    }
    // Task templates are Markdown strings. Never retain host attachments or send-time mentions.
    if (draft.attachments.length || draft.mentions.length)
      api.replace({ text: draft.text, mentions: [], attachments: [] });
    if (draft.text === value) return;
    last.current = draft.text;
    onEdit(draft.text, completion(value, draft.text));
  }, [api, draft, editor, onEdit, value]);
  return null;
}

export function TaskComposer({
  ref,
  value,
  onChange,
  variables,
  disabled,
  invalid,
  describedBy,
  onFocus,
}: {
  ref: Ref<TemplateInputHandle>;
  value: string;
  onChange: (text: string) => void;
  variables: readonly VariableChoice[];
  disabled: boolean;
  invalid: boolean;
  describedBy: string;
  onFocus: () => void;
}) {
  const editor = useRef<PluginComposerApi | null>(null);
  const [key, renew] = useState(() => crypto.randomUUID());
  const [target, setTarget] = useState<Completion | null>(null);
  const term = target?.query.toLowerCase();
  const items = target ? variables.filter((variable) => !term || matchesVariable(variable, term)) : [];
  const options = useComposerOptions({
    open: !!target && !disabled,
    label: "Task variables",
    items,
    dismiss: () => setTarget(null),
    itemKey: (item) => item.key,
    render: (item) => (
      <span className="trg-picker-text" title={tooltip(item)}>
        {item.label}
        <code className="trg-picker-note">{variableToken(item.key)}</code>
      </span>
    ),
    insert: (item) => {
      if (!target || disabled) return;
      const text = value.slice(0, target.start) + variableToken(item.key) + value.slice(target.end);
      editor.current?.replace((current) => (current.text === value ? { text, mentions: [] } : current));
    },
  });
  useImperativeHandle(
    ref,
    () => ({
      insert(key) {
        if (!disabled && variables.some((v) => v.key === key))
          editor.current?.insert(variableToken(key), { at: "cursor" });
      },
      focus() {
        if (!disabled) editor.current?.focus();
      },
    }),
    [disabled, variables],
  );
  const chips = new Map(
    templateSegments(value, variables).flatMap((segment) =>
      segment.kind === "variable" ? [[segment.key, segment] as const] : [],
    ),
  );
  return (
    <div
      className="trg-task-composer"
      role="group"
      aria-label="Task description"
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      tabIndex={-1}
      inert={disabled}
      onFocus={onFocus}
      onBlur={options.close}
      onKeyDownCapture={options.keyDown}
    >
      <strong>Task description</strong>
      <div className="trg-prompt-editor">
        <div onPointerDownCapture={options.close}>
          <Composer
            key={key}
            draftKey={key}
            threadIds={[]}
            projectId={null}
            providerId={null}
            environmentId={null}
            autoFocus={false}
            placeholder="Write a task description. Type {{ for variables"
            submitLabel="Apply description"
            destination={
              <Draft
                editor={editor}
                value={value}
                onEdit={(text, next) => {
                  options.reset();
                  setTarget(next);
                  onChange(text);
                }}
              />
            }
            onSubmit={({ input }) => {
              // BB clears its composer after submission. Reopen the local draft with the applied text.
              const part = input[0];
              if (part?.type === "text") onChange(part.text);
              options.close();
              renew(crypto.randomUUID());
            }}
          />
        </div>
        {options.menu}
      </div>
      {chips.size > 0 && (
        <div className="trg-actions trg-task-note" role="group" aria-label="Variables in description">
          <span className="trg-muted">Variables</span>
          {Array.from(chips.values(), (chip) => (
            <VariableChip key={chip.key} chip={chip} />
          ))}
        </div>
      )}
    </div>
  );
}
