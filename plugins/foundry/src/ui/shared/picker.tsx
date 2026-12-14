import { Icon, searchOptions } from "../bb";
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import "./shared.css";

export type Choice = { value: string; label: string; aliases?: readonly string[]; icon?: ReactNode; note?: string };

type PickerProps = {
  id?: string | undefined;
  name?: string | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
  /** Accessible name when the control has no associated <label>. */
  label?: string | undefined;
  describedBy?: string | undefined;
  listLabel: string;
  choices: readonly Choice[];
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  invalid?: boolean | undefined;
  disabled?: boolean | undefined;
  /** Visible progress or failure note above the options. */
  status?: string | undefined;
  /** Shown in place of the options when nothing matches. */
  emptyText?: string | undefined;
  /** A screen reader announcement for the open list, such as a match count. */
  announce?: ((count: number, query: string | null) => string) | undefined;
  normalizeQuery?: (value: string) => string;
  /** Matches typed text. The host's fuzzy search over labels and aliases applies when omitted. */
  filter?: ((choice: Choice, query: string) => boolean) | undefined;
  custom?: ((query: string) => Choice | null) | undefined;
  /** Enter opens a closed list, and never submits the surrounding form. */
  openOnEnter?: boolean | undefined;
  /** Typing a choice's exact label commits it at once, ignoring case, spaces, underscores and slashes. */
  commitExactMatch?: boolean | undefined;
};

function matchKey(value: string) {
  return value
    .toLowerCase()
    .replace(/[_/\s]+/g, " ")
    .trim();
}

// One editable combobox (WAI-ARIA list autocomplete) shared by every picker:
// focus stays in the input, arrows move the active option, Enter commits and
// Escape restores the committed value.
export function Picker({
  id,
  name,
  inputRef,
  label,
  describedBy,
  listLabel,
  choices,
  value,
  onChange,
  placeholder,
  invalid,
  disabled,
  status,
  emptyText = "No matches",
  announce,
  normalizeQuery,
  filter,
  custom,
  openOnEnter = false,
  commitExactMatch = false,
}: PickerProps) {
  const generated = useId();
  const inputId = id ?? `${generated}-input`;
  const listId = `${generated}-list`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const selected = choices.find((choice) => choice.value === value);
  const matches =
    query === null
      ? choices
      : filter
        ? choices.filter((choice) => filter(choice, query))
        : searchOptions({
            options: choices,
            query,
            getLabel: (choice) => choice.label,
            getAliases: (choice) => choice.aliases ?? [],
          });
  const extra = query?.trim() ? custom?.(query.trim()) : null;
  const visible = extra && !choices.some((choice) => choice.value === extra.value) ? [...matches, extra] : matches;
  const current = open ? visible[active] : undefined;
  const optionId = (index: number) => `${listId}-${index}`;

  useEffect(() => {
    if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, listId]);

  const close = () => {
    setOpen(false);
    setQuery(null);
  };
  useEffect(() => {
    if (disabled) close();
  }, [disabled]);

  const show = () => {
    if (disabled || open) return;
    setOpen(true);
    setActive(
      Math.max(
        0,
        choices.findIndex((choice) => choice.value === value),
      ),
    );
  };
  const commit = (choice: Choice) => {
    close();
    if (choice.value !== value) onChange(choice.value);
  };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const move = (next: number) => {
      event.preventDefault();
      setActive(Math.min(Math.max(next, 0), Math.max(visible.length - 1, 0)));
    };
    switch (event.key) {
      case "ArrowDown":
        if (!open || event.altKey) {
          event.preventDefault();
          show();
        } else move(active + 1);
        break;
      case "ArrowUp":
        if (open) move(active - 1);
        break;
      case "PageDown":
        if (open) move(active + 8);
        break;
      case "PageUp":
        if (open) move(active - 8);
        break;
      case "Enter":
        if (event.nativeEvent.isComposing || (!open && !openOnEnter)) break;
        event.preventDefault();
        if (!open) show();
        else if (current) commit(current);
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        break;
      case "Tab":
        close();
        break;
    }
  };

  const lead = query === null ? selected?.icon : undefined;
  return (
    <div className="trg-picker" data-open={open || undefined} data-lead={lead ? true : undefined}>
      {lead && (
        <span className="trg-picker-lead" aria-hidden>
          {lead}
        </span>
      )}
      <input
        ref={inputRef}
        id={inputId}
        name={name}
        className="trg-picker-input"
        role="combobox"
        type="text"
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        aria-describedby={describedBy}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={current ? optionId(active) : undefined}
        aria-invalid={invalid || undefined}
        data-value={value}
        disabled={disabled}
        placeholder={selected?.label ?? placeholder}
        value={query ?? selected?.label ?? value}
        onChange={(event) => {
          const text = event.target.value;
          setQuery(normalizeQuery?.(text) ?? text);
          setActive(0);
          setOpen(true);
          if (!commitExactMatch) return;
          const exact = choices.find((choice) => matchKey(choice.label) === matchKey(text));
          if (exact && exact.value !== value) onChange(exact.value);
        }}
        onFocus={(event) => event.target.select()}
        onClick={show}
        onBlur={close}
        onKeyDown={keyDown}
      />
      <Icon name="ChevronDown" className="trg-icon trg-picker-chevron" aria-hidden />
      {open && (
        // A click in the list must not activate a wrapping <label>, which would click the input and reopen it.
        <div className="trg-picker-popup" onClick={(event) => event.preventDefault()}>
          {status && (
            <p className="trg-picker-status" role="status">
              {status}
            </p>
          )}
          {/* Options never take focus; mousedown is cancelled so the input keeps it. */}
          <ul id={listId} role="listbox" aria-label={listLabel} onMouseDown={(event) => event.preventDefault()}>
            {visible.map((choice, index) => (
              <li
                key={`${choice.value}-${index}`}
                id={optionId(index)}
                role="option"
                aria-selected={choice.value === value}
                data-active={index === active || undefined}
                onMouseMove={() => setActive(index)}
                onClick={() => commit(choice)}
              >
                <span className="trg-picker-icon" aria-hidden>
                  {choice.icon}
                </span>
                <span className="trg-picker-text">
                  <span>{choice.label}</span>
                  {choice.note && <span className="trg-picker-note">{choice.note}</span>}
                </span>
                {choice.value === value && <Icon name="Check" className="trg-icon" aria-hidden />}
              </li>
            ))}
          </ul>
          {!visible.length && <p className="trg-picker-status">{emptyText}</p>}
        </div>
      )}
      {announce && (
        <span role="status" className="trg-sr">
          {open ? announce(visible.length, query) : ""}
        </span>
      )}
    </div>
  );
}
