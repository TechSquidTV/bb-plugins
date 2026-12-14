import { useState, useId, type ReactNode } from "react";
import { IconLabel } from "./icon";
export function Disclosure({
  label,
  children,
  className = "",
  defaultOpen = false,
  open,
  onChange,
}: {
  label: ReactNode;
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  open?: boolean;
  onChange?: (expanded: boolean) => void;
}) {
  const id = useId();
  const [local, setLocal] = useState(defaultOpen);
  const expanded = open ?? local;
  return (
    <section className={`trg-disclosure ${className}`} data-expanded={expanded}>
      <button
        type="button"
        className="trg-summary"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => {
          setLocal(!expanded);
          onChange?.(!expanded);
        }}
      >
        <IconLabel name={expanded ? "Minus" : "Plus"}>{label}</IconLabel>
      </button>
      <div id={id} hidden={!expanded}>
        {children}
      </div>
    </section>
  );
}
