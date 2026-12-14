export const MAX_PATHS = 5_000;

export const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const join = (dir: string, name: string) => (dir ? dir + "/" + name : name);
export const inside = (path: string, base: string) => path === base || path.startsWith(base + "/");
export function ancestors(path: string) {
  const dirs: string[] = [];
  for (let dir = parent(path); dir; dir = parent(dir)) dirs.push(dir);
  return dirs;
}
export function roots(paths: string[]) {
  const selected = new Set(paths);
  return [...selected].filter((p) => !ancestors(p).some((a) => selected.has(a)));
}
export const validPath = (p: string) =>
  p.length <= 4096 && p.split("/").every((s) => !!s && !/^(\.{1,2}|\.git)$/i.test(s) && !/[\\\0]/.test(s));
