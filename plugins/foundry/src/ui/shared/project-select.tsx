import type { Project } from "../data/queries";
import { Picker, type Choice } from "./picker";

/** Pass `label` only when no visible <label> wraps the picker, so the visible text stays its name. */
export function ProjectSelect({
  projects,
  value,
  onChange,
  label,
  filter = false,
  disabled = false,
  invalid,
  describedBy,
}: {
  projects: Project[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
  filter?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string | undefined;
}) {
  const all: Choice[] = filter ? [{ value: "", label: "All projects" }] : [];
  const known = projects.some(({ id }) => id === value);
  const missing: Choice[] = value && !known ? [{ value, label: value, note: "Unavailable project" }] : [];
  return (
    <Picker
      label={label}
      listLabel="Projects"
      value={value}
      onChange={onChange}
      disabled={disabled}
      invalid={invalid}
      describedBy={describedBy}
      placeholder={filter ? "All projects" : "Select a project"}
      choices={[...all, ...projects.map(({ id, name }) => ({ value: id, label: name, aliases: [id] })), ...missing]}
    />
  );
}
