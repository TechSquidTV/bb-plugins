/** The bb project ids the `excludedProjects` setting lists, read the same way by the export and bb's UI. */
export function projectIds(value: string | undefined): string[] {
  return (value ?? "").split(/[\s,]+/).filter(Boolean);
}
