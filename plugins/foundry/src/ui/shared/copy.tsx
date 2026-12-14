import { experimental_copyToClipboard, Icon } from "../bb";
import { Button } from "bb-plugins-ui";
import { useState } from "react";
import "./shared.css";

/**
 * Copies text through the host clipboard and keeps a status message for a live region.
 * `copy` resolves to whether the text was copied; a rejected copy counts as a failure.
 */
export function useCopy() {
  const [status, setStatus] = useState("");
  async function copy(text: string, messages: { copied: string; failed: string }) {
    const copied = await experimental_copyToClipboard({ text }).catch(() => false);
    setStatus(copied ? messages.copied : messages.failed);
    return copied;
  }
  return { status, setStatus, copy };
}

/** A copyable value. Long IDs are shortened in the middle; pass `full` for text that must stay readable. */
export function CopyId({ value, label, full = false }: { value: string; label: string; full?: boolean }) {
  const { status, copy } = useCopy();
  return (
    <span className="trg-copy">
      <code title={value} data-full={full || undefined}>
        {!full && value.length > 20 ? value.slice(0, 11) + "…" + value.slice(-6) : value}
      </code>
      <Button
        tone="ghost"
        className="trg-copy-button"
        title={`Copy ${label.toLowerCase()}`}
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => {
          void copy(value, { copied: `${label} copied.`, failed: `Could not copy ${label.toLowerCase()}.` });
        }}
      >
        <Icon name="Copy" className="trg-icon" aria-hidden />
      </Button>
      <span className="trg-sr" role="status">
        {status}
      </span>
    </span>
  );
}
