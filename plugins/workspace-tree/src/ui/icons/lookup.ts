// Exact names take priority, followed by the longest matching suffix.
export function fileIcon(name: string, names: ReadonlyMap<string, string>, extensions: ReadonlyMap<string, string>) {
  let id = names.get(name);
  let suffix = name;
  while (!id && suffix.includes(".")) {
    suffix = suffix.slice(suffix.indexOf(".") + 1);
    id = extensions.get(suffix);
  }
  return { id, suffix };
}
