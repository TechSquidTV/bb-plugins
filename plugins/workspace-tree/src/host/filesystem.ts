import * as fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isAbsolute, resolve, relative, sep } from "node:path";
import type { Operation, Entry, Result } from "../shared/contract";
import { emptyResult, errorMessage } from "../shared/workspace";
import { ancestors, inside, parent, nameOf, join, roots, validPath } from "../shared/paths";
import { preferences } from "./preferences";
import { incrementFileName } from "./upstream";
const exec = promisify(execFile);
const priority = "IUACRTMD!";
export function parseStatus(raw: string, prefix = "") {
  const badges = new Map<string, string>();
  const records = raw.split("\0");
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;
    const xy = record.slice(0, 2);
    if (/[RC]/.test(xy)) i++;
    const full = record.slice(3).replace(/\/$/, "");
    if (!full.startsWith(prefix)) continue;
    const path = full.slice(prefix.length);
    const letter =
      xy.includes("U") || xy === "AA" || xy === "DD"
        ? "!"
        : xy === "??"
          ? "U"
          : xy === "!!"
            ? "I"
            : xy.trim().slice(-1);
    if (!path) continue;
    badges.set(path, letter);
    for (const dir of ancestors(path)) {
      if (letter !== "I" && priority.indexOf(letter) > priority.indexOf(badges.get(dir) ?? "I"))
        badges.set(dir, letter);
    }
  }
  return Object.fromEntries(badges);
}
async function status(root: string, result: Result) {
  const git = async (...args: string[]) =>
    (
      await exec("git", ["--no-optional-locks", ...args], {
        cwd: root,
        timeout: 15000,
        maxBuffer: 32 * 1024 * 1024,
        // The check below reads Git's untranslated message.
        env: { ...process.env, LC_ALL: "C" },
      })
    ).stdout;
  try {
    const prefix = (await git("rev-parse", "--show-prefix")).replace(/\r?\n$/, "");
    result.badges = parseStatus(
      await git("status", "--porcelain=v1", "-z", "--ignored=matching", "-uall", "--", "."),
      prefix,
    );
  } catch (err) {
    // A checkout need not be a Git repository, and a machine need not have Git.
    if (!missing(err) && !(err instanceof Error && err.message.includes("not a git repository")))
      result.warning = "Git status unavailable";
  }
}
function missing(err: unknown) {
  return err instanceof Error && "code" in err && err.code === "ENOENT";
}
// macOS 15 added /usr/bin/trash. Earlier releases ask Finder, which needs Automation access.
const finderTrash = [
  "on run argv",
  "set target to POSIX file (item 1 of argv)",
  'tell application "Finder" to delete target',
  "end run",
].flatMap((line) => ["-e", line]);
async function trash(path: string) {
  if (process.platform === "darwin")
    return exec("/usr/bin/trash", [path]).catch((err: unknown) => {
      if (!missing(err)) throw err;
      return exec("/usr/bin/osascript", [...finderTrash, path]);
    });
  if (process.platform === "win32")
    return exec(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        'Add-Type -AssemblyName Microsoft.VisualBasic; $p=$env:BB_TREE_TARGET; if(Test-Path -LiteralPath $p -PathType Container){[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p,"OnlyErrorDialogs","SendToRecycleBin")}else{[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p,"OnlyErrorDialogs","SendToRecycleBin")}',
      ],
      { env: { ...process.env, BB_TREE_TARGET: path } },
    );
  return exec("gio", ["trash", path]).catch((err: unknown) => {
    throw missing(err) ? new Error("Trash needs the gio command on this machine", { cause: err }) : err;
  });
}
async function stat(path: string) {
  try {
    return await fs.lstat(path);
  } catch (err) {
    if (missing(err)) return;
    throw err;
  }
}
/**
 * Runs a multi-item mutation in order. A failure before any change throws.
 * After a partial run the result reports what finished, plus the failure as a
 * warning, so the client can follow the items that moved. Never retries.
 */
async function sequence(result: Result, total: number, steps: (replaced: { path?: string }) => Promise<void>) {
  const replaced: { path?: string } = {};
  try {
    await steps(replaced);
  } catch (err) {
    const reason = errorMessage(err).replace(/\.$/, "");
    const restore = replaced.path ? ` ${replaced.path} was moved to Trash and can be restored from there.` : "";
    if (!result.changed.length) throw new Error(reason + "." + restore, { cause: err });
    result.warning = `Stopped after ${result.changed.length} of ${total} items: ${reason}.${restore}`;
  }
}
export async function run(cwd: string, op: Operation) {
  if (!isAbsolute(cwd)) throw new Error("Expected an absolute checkout");
  const root = await fs.realpath(cwd);
  const result = emptyResult(cwd, sep);
  function absolute(path: string) {
    const target = resolve(root, path);
    const rel = relative(root, target);
    if (
      rel.split(sep).join("/") !== path ||
      isAbsolute(rel) ||
      (path !== "" && !validPath(path)) ||
      (process.platform === "win32" && path.split("/").some((part) => /[. ]$|:/.test(part)))
    )
      throw new Error("Invalid path");
    return target;
  }
  // Never traverse directory links, even for stale selections or create-with-parents.
  /** Checks each directory in `path`. With `created`, makes missing ones and records them. */
  async function directory(path: string, created?: string[]) {
    let dir = "";
    for (const part of path ? path.split("/") : []) {
      dir = join(dir, part);
      const target = absolute(dir);
      const info = await stat(target);
      if (!info && created) {
        await fs.mkdir(target);
        created.push(target);
      } else if (!info?.isDirectory()) throw new Error("Unavailable directory: " + dir);
    }
    return absolute(dir);
  }
  /** Runs `step` after making the missing parents of `path`, and removes them again if it fails. */
  async function withParents(path: string, step: () => Promise<void>) {
    const created: string[] = [];
    try {
      await directory(parent(path), created);
      await step();
    } catch (err) {
      for (const dir of created.reverse()) await fs.rmdir(dir).catch(() => undefined);
      throw err;
    }
  }
  async function source(path: string) {
    await directory(parent(path));
    const info = await fs.lstat(absolute(path));
    if (!info.isDirectory() && !info.isFile() && !info.isSymbolicLink()) throw new Error("Unsupported file");
    return info;
  }
  if (op.kind === "read") {
    const expanded = new Set(op.expanded);
    const prefs = await preferences(root);
    result.compact = prefs.compact;
    result.warning = prefs.warning;
    async function read(dir: string, probe = false) {
      const list: Entry[] = [];
      const siblings = new Set<string>();
      const times = new Map<string, number>();
      if (prefs.conditional) for (const name of await fs.readdir(absolute(dir))) siblings.add(name);
      for await (const item of await fs.opendir(absolute(dir), {
        bufferSize: probe ? 3 : 128,
      })) {
        const path = join(dir, item.name);
        if (!validPath(path) || prefs.hidden(path, siblings)) continue;
        if (probe && (list.length || !item.isDirectory())) return [];
        list.push({
          path,
          folder: item.isDirectory(),
          link: item.isSymbolicLink(),
        });
        if (!probe && !item.isDirectory() && prefs.order === "modified")
          times.set(path, (await stat(absolute(path)))?.mtimeMs ?? 0);
      }
      return prefs.sort(list, times);
    }
    async function visit(list: Entry[]) {
      for (const entry of list) result.entries.push(entry);
      for (const item of list) {
        if (!item.folder || (!prefs.compact && !expanded.has(item.path))) continue;
        try {
          const children = await read(item.path, !expanded.has(item.path));
          if (expanded.has(item.path) || (children.length === 1 && children[0]?.folder)) await visit(children);
        } catch {
          if (expanded.has(item.path)) result.warning = "Cannot read " + item.path;
        }
      }
    }
    await Promise.all([status(root, result), read("").then(visit)]);
    // Propagate first, then ship only the decorations the remote client can display.
    const visible = new Set(result.entries.map((e) => e.path));
    for (const path of Object.keys(result.badges)) if (!visible.has(path)) delete result.badges[path];
    return result;
  }
  if (op.kind === "folder" || op.kind === "file") {
    await withParents(op.target, async () => {
      if (await stat(absolute(op.target))) throw new Error("Name already exists");
      if (op.kind === "folder") await fs.mkdir(absolute(op.target));
      else await fs.writeFile(absolute(op.target), "", { flag: "wx" });
    });
    result.changed.push(op.target);
  } else if (op.kind === "rename") {
    const info = await source(op.source);
    if (inside(op.target, op.source)) throw new Error("Choose a different name");
    await withParents(op.target, async () => {
      const dest = await stat(absolute(op.target));
      if (
        dest &&
        !(
          op.target.toLowerCase() === op.source.toLowerCase() &&
          dest.ino === info.ino &&
          dest.dev === info.dev &&
          !(await fs.readdir(absolute(parent(op.target)))).includes(nameOf(op.target))
        )
      )
        throw new Error("Name already exists");
      await fs.rename(absolute(op.source), absolute(op.target));
    });
    result.changed.push(op.target);
  } else if ("sources" in op) {
    const sources = roots(op.sources);
    if (op.kind === "trash" || op.kind === "delete") {
      // Check later items before touching the first. Recheck each at removal
      // time because earlier operations can take time or change the tree.
      for (const path of sources.slice(1)) await source(path);
      await sequence(result, sources.length, async () => {
        for (const path of sources) {
          await source(path);
          if (op.kind === "trash") await trash(absolute(path));
          else await fs.rm(absolute(path), { recursive: true });
          result.changed.push(path);
        }
      });
    } else if ("target" in op) {
      await directory(op.target);
      const plan = new Map<string, string>();
      for (const path of sources) {
        const info = await source(path);
        if (inside(op.target, path)) throw new Error("Cannot transfer into itself");
        let dest = join(op.target, nameOf(path));
        if (op.kind === "move" && dest === path) continue;
        if (op.kind === "copy") {
          while (plan.has(dest) || (await stat(absolute(dest))))
            dest = join(op.target, incrementFileName(nameOf(dest), info.isDirectory()));
        } else {
          if (plan.has(dest) || sources.some((p) => inside(p, dest))) throw new Error("Overlapping destinations");
          const existing = await stat(absolute(dest));
          if (existing) {
            if (existing.dev === info.dev && existing.ino === info.ino)
              throw new Error("Source and destination are the same item");
            result.conflicts.push(dest);
          }
        }
        plan.set(dest, path);
      }
      if (result.conflicts.some((p) => !op.replace.includes(p))) return result;
      const conflicts = result.conflicts;
      result.conflicts = [];
      await sequence(result, plan.size, async (replaced) => {
        for (const [dest, path] of plan) {
          if (conflicts.includes(dest)) {
            await trash(absolute(dest));
            replaced.path = dest;
          }
          if (op.kind === "move" && (await stat(absolute(dest)))) throw new Error("Destination changed during move");
          if (op.kind === "move") await fs.rename(absolute(path), absolute(dest));
          else
            await fs.cp(absolute(path), absolute(dest), {
              recursive: true,
              force: false,
              errorOnExist: true,
              verbatimSymlinks: true,
            });
          delete replaced.path;
          result.changed.push(dest);
        }
      });
    }
  }
  return result;
}
