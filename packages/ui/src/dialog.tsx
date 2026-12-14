import { createPortal } from "react-dom";
import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { Button } from "./button";

/**
 * A native modal dialog. It opens on mount and focuses `initialFocus`, or the dialog's first
 * control. Escape closes it unless `busy`. On unmount it returns focus to the element that had
 * it, or to `fallbackFocus` when that element is gone.
 */
export function Dialog({
  title,
  describedBy,
  className = "",
  showClose = false,
  hostMenu = false,
  busy = false,
  initialFocus,
  fallbackFocus,
  onClose,
  children,
}: {
  title: ReactNode;
  describedBy?: string | undefined;
  className?: string;
  showClose?: boolean;
  hostMenu?: boolean;
  busy?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  /** A selector for the element to focus when the opener no longer exists. */
  fallbackFocus?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  // Read once: the effect only runs on mount.
  const focus = useRef({ initialFocus, fallbackFocus });
  // Set when the effect cleanup closes the dialog, so its close event is not reported.
  const closedHere = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    const { initialFocus: first, fallbackFocus: fallback } = focus.current;
    if (dialog && !dialog.open) {
      if (hostMenu) dialog.show();
      else dialog.showModal();
    }
    first?.current?.focus();
    return () => {
      if (dialog?.open) {
        closedHere.current = true;
        dialog.close();
      }
      const target =
        previous instanceof HTMLElement && previous.isConnected
          ? previous
          : fallback
            ? document.querySelector<HTMLElement>(fallback)
            : null;
      target?.focus();
    };
  }, [hostMenu]);
  const content = (
    <dialog
      className={`bbui-dialog ${className}`.trim()}
      ref={ref}
      aria-modal="true"
      aria-labelledby={heading}
      aria-describedby={describedBy}
      onKeyDown={(e) => {
        if (!hostMenu || !(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          if (!busy) onClose();
        }
        if (e.key === "Tab") {
          const controls = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>(
              "button:enabled, textarea:enabled, input:enabled, select:enabled, a[href], [tabindex='0']",
            ),
          );
          const first = controls[0],
            last = controls.at(-1);
          if (first && last && e.target === (e.shiftKey ? first : last)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
          }
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        // A cancel that cannot be prevented is followed by a close event, handled below.
        if (!busy && event.cancelable) onClose();
      }}
      onClose={(event) => {
        // Chromium closes a modal on a repeated Escape without user activation even when
        // cancel is prevented. Reopen while busy; otherwise report the close.
        if (closedHere.current) closedHere.current = false;
        else if (!busy) onClose();
        else if (hostMenu) event.currentTarget.show();
        else event.currentTarget.showModal();
      }}
    >
      <h2 id={heading}>{title}</h2>
      {children}
      {showClose && (
        <div className="bbui-actions">
          <Button onClick={onClose} disabled={busy}>
            Close
          </Button>
        </div>
      )}
    </dialog>
  );
  // BB mounts its menus in the document, outside the browser's modal top layer.
  return hostMenu ? createPortal(<div className="bbui-host-dialog">{content}</div>, document.body) : content;
}

/** A confirmation dialog. Cancel has initial focus; the action reports its pending state. */
export function Confirm({
  title,
  children,
  label,
  cancelLabel = "Cancel",
  pending,
  disabled,
  failure,
  danger,
  fallbackFocus,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  label: string;
  cancelLabel?: string;
  pending: boolean;
  disabled?: boolean;
  /** Shown above the actions when the confirmed action failed, such as a `Failure`. */
  failure?: ReactNode;
  danger?: boolean;
  /** A selector for the element to focus when the opener no longer exists, such as a closed menu item. */
  fallbackFocus?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const description = useId();
  return (
    <Dialog
      title={title}
      describedBy={description}
      busy={pending}
      initialFocus={cancel}
      {...(fallbackFocus && { fallbackFocus })}
      onClose={onClose}
    >
      <div id={description}>{children}</div>
      {failure}
      <div className="bbui-actions">
        <Button ref={cancel} onClick={onClose} disabled={pending}>
          {cancelLabel}
        </Button>
        <Button tone={danger ? "danger" : undefined} onClick={onConfirm} disabled={pending || disabled}>
          {label}
        </Button>
      </div>
    </Dialog>
  );
}
