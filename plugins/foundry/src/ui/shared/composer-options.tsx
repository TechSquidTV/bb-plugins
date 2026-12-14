import { useCallback, useState, type KeyboardEvent, type ReactNode } from "react";

// BB reports draft snapshots rather than a caret. Ignore the unchanged suffix.
export function editEnd(previous: string, text: string) {
  let end = text.length,
    oldEnd = previous.length;
  while (end && oldEnd && text[end - 1] === previous[oldEnd - 1]) {
    end--;
    oldEnd--;
  }
  return end;
}

export function useComposerOptions<T>({
  open,
  label,
  items,
  pending = false,
  dismiss,
  insert,
  itemKey,
  render,
}: {
  open: boolean;
  label: string;
  items: readonly T[];
  pending?: boolean;
  dismiss: () => void;
  insert: (item: T) => void;
  itemKey: (item: T, index: number) => string;
  render: (item: T) => ReactNode;
}) {
  const [index, highlight] = useState(0);
  function close() {
    highlight(0);
    dismiss();
  }
  function choose(item: T) {
    insert(item);
    close();
  }
  function keyDown(e: KeyboardEvent) {
    if (!open || e.nativeEvent.isComposing || e.defaultPrevented) return;
    if (e.key === "Escape") {
      close();
    } else if (items.length && (e.key === "ArrowDown" || e.key === "ArrowUp"))
      highlight((index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
    else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
      const choice = items[index];
      if (choice) choose(choice);
      else if (!pending) return;
    } else {
      if (["ArrowLeft", "ArrowRight", "Home", "End", "Tab"].includes(e.key)) close();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  return {
    reset: useCallback(() => highlight(0), []),
    keyDown,
    close,
    menu:
      open && items.length > 0 ? (
        <div className="trg-picker-popup">
          <ul role="listbox" aria-label={label}>
            {items.map((item, i) => (
              <li
                key={itemKey(item, i)}
                role="option"
                aria-selected={i === index}
                data-active={i === index || undefined}
                ref={(el) => {
                  if (i === index) el?.scrollIntoView?.({ block: "nearest" });
                }}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(item)}
              >
                {render(item)}
              </li>
            ))}
          </ul>
        </div>
      ) : null,
  };
}
