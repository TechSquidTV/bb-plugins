import { useId, useLayoutEffect, useRef, useState } from "react";
import { groups, variableToken } from "../../../core/variables";
import { DisclosureChevron } from "../../shared/icon";
import { glyph, matchesVariable, tooltip, type VariableChoice } from "./variables";
import "../tasks.css";

/** Searchable menu that inserts a variable into the field that last had focus. */
export function VariableMenu({
  variables,
  target,
  onInsert,
  disabled = false,
}: {
  variables: readonly VariableChoice[];
  /** Visible name of the field that receives the variable. */
  target: string;
  onInsert: (key: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const term = query.trim().toLowerCase();
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const matches = variables.filter((variable) =>
    term ? matchesVariable(variable, term) : !collapsed.some((parent) => variable.key.startsWith(parent + ".")),
  );
  function expand(key: string, index: number) {
    setActive(index);
    setCollapsed((old) => (old.includes(key) ? old.filter((item) => item !== key) : [...old, key]));
  }
  const current = Math.min(active, matches.length - 1);
  // Consecutive matches from the same group, each with the index of its first option.
  const runs: { group: VariableChoice["group"]; start: number; items: VariableChoice[] }[] = [];
  matches.forEach((variable, index) => {
    const last = runs.at(-1);
    if (last?.group === variable.group) last.items.push(variable);
    else runs.push({ group: variable.group, start: index, items: [variable] });
  });

  useLayoutEffect(() => {
    if (open) search.current?.focus({ preventScroll: true });
  }, [open]);

  useLayoutEffect(() => {
    if (open) document.getElementById(id + "-option-" + current)?.scrollIntoView({ block: "nearest" });
  }, [open, current, id]);

  function close(refocus: boolean) {
    setOpen(false);
    setQuery("");
    setActive(0);
    if (refocus) toggle.current?.focus();
  }
  function choose(key: string) {
    close(false);
    onInsert(key);
  }

  return (
    <div
      className="trg-variable-menu"
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget)) close(false);
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="bbui-button trg-task-chip"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-popup` : undefined}
        aria-describedby={`${id}-target`}
        disabled={disabled || variables.length === 0}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (open) close(true);
          else setOpen(true);
        }}
      >
        <span aria-hidden className="trg-variable-glyph">
          {"{ }"}
        </span>
        Insert variable
      </button>
      <span id={`${id}-target`} className="trg-sr">
        Inserts into {target}
      </span>
      {open && (
        <div
          id={`${id}-popup`}
          className="trg-variable-popup"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            close(true);
          }}
        >
          <input
            ref={search}
            type="search"
            role="combobox"
            aria-label={`Search variables to insert into ${target}`}
            aria-expanded
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={matches[current] ? `${id}-option-${current}` : undefined}
            placeholder="Search variables…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              const last = matches.length - 1;
              const selected = matches[current];
              if (!term && selected?.type === "Object" && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
                if (collapsed.includes(selected.key) === (event.key === "ArrowRight")) expand(selected.key, current);
              } else if (event.key === "ArrowDown") setActive(current >= last ? 0 : current + 1);
              else if (event.key === "ArrowUp") setActive(current <= 0 ? last : current - 1);
              else if (event.key === "Home") setActive(0);
              else if (event.key === "End") setActive(last);
              else if (event.key === "Enter") {
                const match = matches[current];
                if (match) choose(match.key);
              } else if (event.key === "Tab") {
                close(false);
                return;
              } else return;
              event.preventDefault();
            }}
          />
          {/* A grouped listbox: each source group is labelled, and objects expand with Left and Right. */}
          <div id={`${id}-list`} role="listbox" aria-label="Variables" className="trg-variable-list">
            {runs.map(({ group, start, items }) => (
              <ul key={start} role="group" aria-labelledby={`${id}-group-${start}`}>
                <li role="presentation" id={`${id}-group-${start}`} className="trg-variable-group">
                  {groups[group]}
                </li>
                {items.map((variable, offset) => {
                  const index = start + offset;
                  const { key, label, type } = variable;
                  const branch = type === "Object" && !term;
                  const open = branch && !collapsed.includes(key);
                  return (
                    <li
                      key={key}
                      id={`${id}-option-${index}`}
                      role="option"
                      className="trg-variable-item"
                      title={tooltip(variable)}
                      aria-selected={index === current}
                      aria-describedby={branch ? `${id}-${open ? "expanded" : "collapsed"}` : undefined}
                      data-active={index === current || undefined}
                      style={{
                        paddingInlineStart: group === "outputs" && !term ? (key.split(".").length - 1) * 12 : 0,
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseMove={() => setActive(index)}
                      onClick={() => choose(key)}
                    >
                      <span className="trg-variable-toggle" data-expanded={branch ? open : undefined} aria-hidden>
                        {branch && (
                          <span
                            data-toggle
                            onClick={(event) => {
                              event.stopPropagation();
                              expand(key, index);
                            }}
                          >
                            <DisclosureChevron />
                          </span>
                        )}
                      </span>
                      <span data-icon={glyph[type]}>{label}</span>
                      <small>{type}</small>
                      <code>{variableToken(key)}</code>
                    </li>
                  );
                })}
              </ul>
            ))}
          </div>
          <span id={`${id}-expanded`} hidden>
            Expanded. Left arrow hides its fields.
          </span>
          <span id={`${id}-collapsed`} hidden>
            Collapsed. Right arrow shows its fields.
          </span>
          {matches.length === 0 && (
            <p className="trg-muted" role="status">
              No matching variables.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
