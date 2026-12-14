import { Icon } from "../bb";
import type { ReactNode } from "react";
import "./shared.css";

export function IconLabel({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <Icon name={name} className="trg-icon" aria-hidden />
      {children}
    </>
  );
}

export function DisclosureChevron() {
  return <Icon name="ChevronDown" className="trg-icon trg-chevron" aria-hidden />;
}
