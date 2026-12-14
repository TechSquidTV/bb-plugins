import type { ComponentProps, ReactNode } from "react";
import { Icon } from "../bb";
import "./shared.css";

type Tone = "ready" | "attention" | "unknown";
/** A state shown with both an icon and words. Color only reinforces the tone. */
export type Status = { tone: Tone; icon: string; label: ReactNode };

export function StatusBadge({ tone, icon, label, ...props }: Status & Omit<ComponentProps<"span">, "className">) {
  return (
    <span className="trg-readiness" data-tone={tone} {...props}>
      <Icon name={icon} className="trg-icon" aria-hidden />
      <span className="trg-readiness-text">{label}</span>
    </span>
  );
}
