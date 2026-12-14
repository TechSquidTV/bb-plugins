// SettingsSection, SettingsRowList, and SettingsDetailRow adapted from BB's settings-section registry item.
import type { ReactNode } from "react";
import "./shared.css";

export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="trg-settings-group" data-settings-anchor={title}>
      <h2>{title}</h2>
      <div className="trg-settings-rows">{children}</div>
    </section>
  );
}

export function SettingsRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="trg-settings-row">
      <div className="trg-stack">
        <div>{label}</div>
        {description && <div className="trg-muted">{description}</div>}
      </div>
      {children && <div className="trg-setting-value">{children}</div>}
    </div>
  );
}
