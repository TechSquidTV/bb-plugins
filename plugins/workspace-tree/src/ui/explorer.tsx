import { layout, windowRows, rowHeight } from "./viewport";
import { TreeIcon } from "./icons/tree-icon";
import { useExplorerView } from "./use-explorer-view";
import { Palette, FilePlus, FolderPlus, LocateFixed, RefreshCw, ChevronsDownUp, type LucideIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, useMemo, type KeyboardEvent, type DragEvent } from "react";
import {
  useBbNavigate,
  experimental_usePluginId as usePluginId,
  experimental_copyToClipboard as copyText,
  experimental_Icon as Icon,
  type ExperimentalLiveFileTarget,
} from "@get-bb/plugin-sdk/app";
import * as Menu from "@radix-ui/react-context-menu";
import { useWorkspace } from "./use-workspace";
import type { Operation, Scope } from "../shared/contract";
import { errorMessage } from "../shared/workspace";
import { ancestors, inside, join, nameOf, parent, roots, validPath } from "../shared/paths";
import { actionSelection, clipboardPaths, hostPath, remap, select, type Row } from "./tree";
import { reveal, themes, type Theme, store, stored, type View, type Clip } from "./state";
import { Button, Confirm, Failure } from "bb-plugins-ui";
import "./style.css";

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = (event: { metaKey: boolean; ctrlKey: boolean }) => (mac ? event.metaKey : event.ctrlKey);
const copyDrop = (event: DragEvent) => (mac ? event.altKey : event.ctrlKey);
type Edit = { kind: "file" | "folder" | "rename"; dir: string; source: string };
type Action = [string, string, () => void];
const labels: Record<string, string> = {
  M: "Modified",
  U: "Untracked",
  A: "Added",
  D: "Deleted",
  "!": "Conflict",
  T: "Type changed",
  R: "Renamed",
  C: "Copied",
  I: "Ignored",
};

/** A change that needs confirmation before it runs. */
type Question = { title: string; detail: string; label: string; danger: boolean; accept: () => void };

export function Explorer({ scope, id }: { scope: Scope; id: string }) {
  const nav = useBbNavigate();
  const { view, set, top, setTop, scroll } = useExplorerView(id);
  const themeKey = usePluginId() + ":theme";
  const [theme, setTheme] = useState<Theme>(() => themes.find((t) => t === stored(themeKey)) ?? "Seti");
  const [height, setHeight] = useState(480);

  const { data, rowsFor, loading, readError, retry, call, busy, revision } = useWorkspace(scope, view.expanded, set);
  const [edit, editing] = useState<Edit>();
  const [error, report] = useState("");

  const [drop, highlight] = useState<string>();
  const [question, ask] = useState<Question>();
  const treeId = useId();
  const tree = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const submitted = useRef(false);
  // The name the host last refused. Leaving the field with it unchanged cancels the edit.
  const refused = useRef<string | undefined>(undefined);
  const drag = useRef<string[]>([]);
  const search = useRef({ text: "", time: 0 });
  const rows = useMemo(() => rowsFor(view.expanded, edit?.dir), [rowsFor, view.expanded, edit?.dir]);
  const positions = useMemo(() => layout(rows), [rows]);
  const index = positions.get(view.focus) ?? -1;
  const editIndex = edit ? (positions.get(edit.source || edit.dir) ?? -1) : undefined;
  const insert = edit && !edit.source ? (editIndex ?? -1) + 1 : undefined;
  const windowed = windowRows(rows, positions, top, height, index, editIndex);
  const sticky = windowed.sticky;
  const visible = new Set([...windowed.indices, ...sticky]);
  const offset = (i: number) => (i + Number(insert !== undefined && insert <= i)) * rowHeight;
  const current = rows[index];
  const selected = view.selected;
  const chosenPaths = useMemo(() => new Set(selected), [selected]);
  const directory = current?.folder ? view.focus : parent(view.focus);
  const patch = (next: Partial<View>) => set((v) => ({ ...v, ...next }));
  const focus = () => tree.current?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    const el = tree.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const restored = useRef(false);
  useLayoutEffect(() => {
    const el = tree.current;
    if (loading || !el) return;
    if (!restored.current) {
      restored.current = true;
      if (scroll.current > 0) {
        el.scrollTop = scroll.current;
        setTop(el.scrollTop);
        return;
      }
    }
    if (index < 0 || edit) return;
    const y = index * rowHeight;
    if (y < el.scrollTop + sticky.length * rowHeight)
      el.scrollTop = Math.max(0, y - Math.min(4, rows[index]!.depth) * rowHeight);
    else if (y + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = y + rowHeight - el.clientHeight;
    setTop(el.scrollTop);
  }, [loading, index, view.focus]);
  useLayoutEffect(() => {
    if (!edit || !input.current) return;
    const field = input.current;
    field.focus();
    const dot = field.value.lastIndexOf(".");
    field.setSelectionRange(0, dot > 0 && !current?.folder ? dot : field.value.length);
    field.scrollIntoView({ block: "nearest" });
  }, [edit]);
  function open(path: string) {
    patch({ active: path });
    const target: ExperimentalLiveFileTarget =
      scope.kind === "thread"
        ? { kind: "workspace", environmentId: scope.environmentId, path }
        : { kind: "host", hostId: data.hostId, path: hostPath(data, path) };
    if (!nav.experimental_openFilePreview({ target, location: null })) report("BB could not open " + path);
  }
  function choose(path: string, shift = false, multiple = false) {
    patch(select(rows, view, path, shift, multiple));
  }
  function expand(row: Row, on: boolean) {
    const expanded = new Set(view.expanded);
    for (const path of row.parts) {
      if (on) expanded.add(path);
      else expanded.delete(path);
    }
    patch({
      expanded,
      ...(!on && inside(view.focus, row.path) ? { focus: row.path, selected: [row.path], anchor: row.path } : {}),
    });
  }
  function begin(kind: Edit["kind"], dir = directory) {
    if (kind === "rename" && !current) return;
    // A compact row splits at the edited directory, so its ancestors must be open to show the editor.
    const open = kind === "rename" ? ancestors(view.focus) : dir ? [...ancestors(dir), dir] : [];
    if (open.length) patch({ expanded: new Set([...view.expanded, ...open]) });
    submitted.current = false;
    refused.current = undefined;
    editing({
      kind,
      dir: kind === "rename" ? parent(view.focus) : dir,
      source: kind === "rename" ? view.focus : "",
    });
    report("");
  }
  async function mutate(op: Exclude<Operation, { kind: "read" }>) {
    if (busy.current) return;
    busy.current = true;
    revision.current++;
    report("");
    try {
      const { changed, conflicts, warning } = await call(op);
      if (conflicts.length && op.kind === "move") {
        ask({
          title: "Replace existing items?",
          detail: "Move existing items to Trash and replace " + conflicts.join(", ") + "?",
          label: "Replace",
          danger: true,
          accept: () => void mutate({ ...op, replace: conflicts }),
        });
        return;
      }
      const removed = (p: string) => changed.some((s) => inside(p, s));
      // The user may have expanded folders while the host worked: start from the current view.
      const settle = (current: Set<string>) => {
        const expanded = new Set(current);
        if (op.kind === "rename" || op.kind === "move") {
          const sources = op.kind === "rename" ? [op.source] : roots(op.sources).filter((p) => parent(p) !== op.target);
          sources.forEach((source, i) => {
            const dest = changed[i];
            if (dest)
              for (const p of current)
                if (inside(p, source)) {
                  expanded.delete(p);
                  expanded.add(remap(p, source, dest));
                }
          });
        }
        if (op.kind === "delete" || op.kind === "trash") {
          for (const p of expanded) if (removed(p)) expanded.delete(p);
        } else for (const p of changed) for (const dir of ancestors(p)) expanded.add(dir);
        return expanded;
      };
      let paths = changed;
      if (op.kind === "delete" || op.kind === "trash") {
        // Without a visible focus, continue from the first removed row.
        const start =
          index >= 0
            ? index
            : Math.max(
                0,
                rows.findIndex((r) => removed(r.path)),
              );
        const next =
          rows.slice(start).find((r) => !removed(r.path)) ??
          rows
            .slice(0, start)
            .reverse()
            .find((r) => !removed(r.path));
        paths = next ? [next.path] : [];
      }
      const path = paths[0] ?? (op.kind === "move" ? view.focus : "");
      set((v) => ({
        ...v,
        expanded: settle(v.expanded),
        focus: path,
        anchor: path,
        selected: paths,
        ...(op.kind === "move" ? { clip: undefined } : {}),
      }));
      editing(undefined);
      if (op.kind === "file") open(path);
      else focus();
      if (warning) report(warning);
    } catch (err) {
      submitted.current = false;
      refused.current = input.current?.value.trim();
      report(errorMessage(err));
      input.current?.focus();
    } finally {
      busy.current = false;
      retry();
    }
  }
  /** Saves the edited name. Leaving the field (`blurred`) with a name that cannot be saved cancels instead. */
  function submit(blurred = false) {
    if (!edit || busy.current || submitted.current) return;
    submitted.current = true;
    const name = input.current?.value.trim();
    const invalid = !!name && !validPath(name);
    if (!name || name === nameOf(edit.source) || (blurred && (invalid || name === refused.current))) {
      editing(undefined);
      if (!blurred) focus();
      return;
    }
    if (invalid) {
      submitted.current = false;
      report("Enter a valid relative name.");
      input.current?.focus();
      return;
    }
    const target = join(edit.dir, name);
    if (edit.kind === "rename") void mutate({ kind: "rename", source: edit.source, target });
    else void mutate({ kind: edit.kind, target });
  }
  function remove(permanent = false) {
    if (!selected.length) return;
    ask({
      title: permanent ? "Delete permanently?" : "Move to Trash?",
      detail:
        (permanent ? "Permanently delete " : "Move ") +
        (selected.length === 1 ? selected[0] : selected.length + " items") +
        (permanent ? "? This cannot be undone." : " to Trash?"),
      label: permanent ? "Delete" : "Move to Trash",
      danger: permanent,
      accept: () =>
        void mutate({
          kind: permanent ? "delete" : "trash",
          sources: selected,
        }),
    });
  }
  function clip(kind: Clip["kind"]) {
    if (selected.length) patch({ clip: { kind, sources: roots(selected) } });
  }
  function paste(target = directory) {
    if (view.clip) void mutate({ ...view.clip, target, replace: [] });
  }
  function key(e: KeyboardEvent) {
    if (edit || question) return;
    const command = mod(e),
      k = e.key.toLowerCase();
    const move = (i: number) => {
      const path = rows[Math.max(0, Math.min(rows.length - 1, i))]?.path;
      if (!path) return;
      if (command && !e.shiftKey) patch({ focus: path });
      else choose(path, e.shiftKey, command);
    };
    const row = current;
    if (mac && command && k === "arrowup" && row) {
      if (row.depth) choose(parent(row.parts[0]!));
    } else if (command && k === "a")
      patch({
        focus: view.focus || rows[0]?.path || "",
        selected: rows.map((r) => r.path),
      });
    else if (command && k === "c") clip("copy");
    else if (command && k === "x") clip("move");
    else if (command && k === "v") paste();
    else if (k === "escape") patch({ clip: undefined, selected: [] });
    else if (k === "arrowup") move(index - 1);
    else if (k === "arrowdown" && !(mac && command)) move(index + 1);
    else if (k === "pagedown" || k === "pageup")
      move(index + (k === "pagedown" ? 1 : -1) * Math.max(1, Math.floor((tree.current?.clientHeight ?? 240) / 24) - 1));
    else if (k === "home") move(0);
    else if (k === "end") move(rows.length - 1);
    else if (k === "arrowright" && row?.folder) {
      if (!view.expanded.has(row.path)) expand(row, true);
      else if (rows[index + 1]?.depth === row.depth + 1) move(index + 1);
    } else if (k === "arrowleft" && row) {
      if (row.folder && view.expanded.has(row.path)) expand(row, false);
      else if (row.depth) choose(parent(row.parts[0]!));
    } else if ((mac && command && k === "backspace") || k === "delete")
      remove(mac ? k === "backspace" && e.altKey : e.shiftKey);
    else if (k === "f2" || (mac && k === "enter" && !command)) begin("rename");
    else if (row && (k === "enter" || k === " " || (mac && command && k === "arrowdown"))) {
      if (command && k === " ") choose(row.path, false, true);
      else if (row.folder) expand(row, !view.expanded.has(row.path));
      else open(row.path);
    } else if (!command && !e.altKey && e.key.length === 1) {
      const now = Date.now(),
        last = search.current;
      const text = now - last.time < 800 && last.text !== k ? last.text + k : k;
      search.current = { text, time: now };
      const start = text.length > 1 && index >= 0 ? index : index + 1;
      const ordered = [...rows.slice(start), ...rows.slice(0, start)];
      const found =
        ordered.find((r) => nameOf(r.path).toLowerCase().startsWith(text)) ??
        ordered.find((r) => nameOf(r.path).toLowerCase().includes(text));
      if (found) choose(found.path);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  function field(depth: number) {
    return (
      <div className="wt-row" style={{ paddingLeft: 24 + depth * 14 }} key="edit">
        <TreeIcon
          theme={theme}
          expanded={false}
          entry={
            edit?.kind === "rename" && current ? current : { path: "", folder: edit?.kind === "folder", link: false }
          }
        />
        <input
          ref={input}
          aria-label="Name"
          defaultValue={nameOf(edit?.source ?? "")}
          onBlur={() => {
            if (!busy.current) submit(true);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
            if (e.key === "Escape") {
              e.preventDefault();
              submitted.current = true;
              editing(undefined);
              focus();
            }
          }}
        />
      </div>
    );
  }
  async function copyPaths(absolute: boolean) {
    const paths = selected.includes(view.focus) ? selected : [view.focus];
    const text = clipboardPaths(data, paths, absolute);
    try {
      if (!(await copyText({ text }))) report("Clipboard unavailable");
    } catch {
      report("Clipboard unavailable");
    }
  }
  const actions: Action[] = [
    ["New File…", "", () => begin("file")],
    ["New Folder…", "", () => begin("folder")],
  ];
  if (current) actions.push(["Cut", "X", () => clip("move")], ["Copy", "C", () => clip("copy")]);
  if (view.clip) actions.push(["Paste", "V", () => paste()]);
  if (current) {
    if (!current.folder) actions.unshift(["Open", "", () => open(view.focus)]);
    actions.push(
      ["Copy Path", "", () => void copyPaths(true)],
      ["Copy Relative Path", "", () => void copyPaths(false)],
      ["Rename…", mac ? "↩" : "F2", () => begin("rename")],
      ["Move to Trash", mac ? "⌘⌫" : "Del", () => remove()],
      ["Delete Permanently…", "", () => remove(true)],
    );
  }
  function tool(Glyph: LucideIcon, label: string, action: () => void) {
    return (
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={() => {
          focus();
          action();
        }}
      >
        <Glyph strokeWidth={1.7} />
      </button>
    );
  }
  function emptySpace(target: EventTarget) {
    return target === tree.current || (target instanceof Element && target.classList.contains("wt-plane"));
  }
  function target(e: DragEvent) {
    if (!(e.target instanceof Element)) return "";
    const part = e.target.getAttribute("data-part");
    const row = e.target.closest("[data-dir]");
    if (part && row?.hasAttribute("aria-expanded")) return part;
    return row?.getAttribute("data-dir") ?? "";
  }
  function render(row: Row, rowIndex: number) {
    const { path, folder, parts, depth } = row;
    const expanded = folder && view.expanded.has(path);
    const badge = Object.hasOwn(data.badges, path)
      ? data.badges[path]
      : ancestors(path).some((a) => data.badges[a] === "I")
        ? "I"
        : undefined;
    const cursor = current === row;
    const chosen = parts.some((p) => chosenPaths.has(p));

    const dir = folder ? path : parent(path);
    return (
      <div key={path} role="none">
        <div
          role="treeitem"
          id={treeId + rowIndex}
          aria-level={depth + 1}
          aria-selected={chosen}
          aria-expanded={folder ? expanded : undefined}
          data-cursor={cursor}
          data-drop={drop === path}
          data-dir={dir}
          data-git={badge}
          className="wt-row"
          style={{
            paddingLeft: 6 + depth * 14,
            opacity: view.clip?.kind === "move" && view.clip.sources.some((p) => inside(path, p)) ? 0.5 : 1,
          }}
          title={path + (badge ? " · " + labels[badge] : "") + (row.link ? " · Symbolic link" : "")}
          draggable
          onDragStart={(e) => {
            const selection = actionSelection(view, row, path);
            drag.current = selection.selected;
            patch(selection);
            e.dataTransfer.effectAllowed = "copyMove";
            e.dataTransfer.setData("text/plain", drag.current.join("\n"));
          }}
          onDragEnd={() => {
            highlight(undefined);
            drag.current = [];
          }}
          onContextMenu={(e) => {
            const part = (e.target instanceof Element && e.target.getAttribute("data-part")) || path;
            patch(actionSelection(view, row, part));
          }}
          onClick={(e) => {
            focus();
            if (e.detail > 1) return;
            choose(path, e.shiftKey, mod(e));
            if (!mod(e) && !e.shiftKey) {
              if (folder) expand(row, !expanded);
              else open(path);
            }
          }}
        >
          {depth > 0 && <span className="wt-guides" style={{ width: depth * 14 }} aria-hidden />}
          <span className="wt-arrow">{folder && <Icon name={expanded ? "ChevronDown" : "ChevronRight"} />}</span>
          <TreeIcon entry={row} theme={theme} expanded={expanded} />
          <span className="wt-name">
            {parts.map((p, i) => (
              <span key={p} data-part={p}>
                {i ? " / " : ""}
                {nameOf(p)}
              </span>
            ))}
          </span>
          {badge && badge !== "I" && <b>{folder ? "●" : badge}</b>}
        </div>
      </div>
    );
  }
  return (
    <div className="bbui wt">
      <div className="wt-bar">
        <strong>Explorer</strong>
        <label className="wt-theme" title={"File icons · " + theme}>
          <Palette strokeWidth={1.7} />
          <select
            aria-label="File icon theme"
            value={theme}
            onChange={(e) => {
              const next = themes.find((t) => t === e.target.value);
              if (next) {
                setTheme(next);
                store(themeKey, next);
              }
            }}
          >
            {themes.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        {tool(FilePlus, "New File", () => begin("file"))}
        {tool(FolderPlus, "New Folder", () => begin("folder"))}
        {tool(LocateFixed, "Reveal Active File", () => {
          const path = view.active;
          if (path) set((v) => reveal(v, path));
          else report("No recent workspace file");
        })}
        {tool(RefreshCw, "Refresh", () => {
          report("");
          retry();
        })}
        {tool(ChevronsDownUp, "Collapse All", () => patch({ expanded: new Set(), focus: "", selected: [] }))}
      </div>
      {(error || readError || data.warning) && (
        <div className="wt-error">
          <Failure message={error || readError || data.warning} retry={!error && readError ? retry : undefined} />
          {error && (
            <Button tone="ghost" onClick={() => report("")}>
              Dismiss
            </Button>
          )}
        </div>
      )}
      <Menu.Root>
        <Menu.Trigger asChild>
          <div
            className="wt-tree"
            role="tree"
            aria-activedescendant={index >= 0 ? treeId + index : undefined}
            aria-label="Workspace"
            aria-multiselectable
            tabIndex={0}
            ref={tree}
            onScroll={(e) => {
              scroll.current = e.currentTarget.scrollTop;
              setTop(scroll.current);
            }}
            onKeyDown={key}
            onContextMenu={(e) => {
              if (emptySpace(e.target) && e.clientX) patch({ focus: "", selected: [] });
            }}
            onClick={(e) => {
              if (emptySpace(e.target)) patch({ selected: [], focus: "", anchor: "" });
            }}
            onDragOver={(e) => {
              if (drag.current.length) {
                e.preventDefault();
                e.dataTransfer.dropEffect = copyDrop(e) ? "copy" : "move";
                highlight(target(e));
              }
            }}
            onDragLeave={(e) => {
              if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
                highlight(undefined);
            }}
            onDrop={(e) => {
              if (!drag.current.length) return;
              e.preventDefault();
              e.stopPropagation();
              const sources = drag.current,
                dir = target(e);
              drag.current = [];
              highlight(undefined);
              const perform = (kind: Clip["kind"]) => void mutate({ kind, sources, target: dir, replace: [] });
              if (copyDrop(e)) perform("copy");
              else
                ask({
                  title: "Move items?",
                  detail: "Move " + sources.length + " item(s) to " + (dir || "workspace root") + "?",
                  label: "Move",
                  danger: false,
                  accept: () => perform("move"),
                });
            }}
          >
            <div
              className="wt-plane"
              role="none"
              style={{
                height: (rows.length + Number(insert !== undefined)) * rowHeight,
              }}
            >
              {[...visible].map((i) => {
                const row = rows[i]!;
                const slot = sticky.indexOf(i);
                return (
                  <div
                    className="wt-slot"
                    data-sticky={slot >= 0}
                    key={row.path}
                    role="none"
                    style={{
                      top: slot >= 0 ? top + slot * rowHeight : offset(i),
                    }}
                  >
                    {edit?.source && i === editIndex ? field(row.depth) : render(row, i)}
                  </div>
                );
              })}
              {insert !== undefined && (
                <div className="wt-slot" style={{ top: insert * rowHeight }} key="new-entry">
                  {field(insert === 0 ? 0 : rows[insert - 1]!.depth + 1)}
                </div>
              )}
            </div>
            {!rows.length && !edit && (
              <div className="wt-empty" role={loading ? "status" : undefined}>
                {loading ? "Loading…" : "Empty folder"}
              </div>
            )}
          </div>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content
            className="bbui wt-menu"
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              if (!input.current && !question) focus();
            }}
          >
            {actions.map(([label, shortcut, action]) => (
              <Menu.Item key={label} onSelect={action}>
                {label}
                <small>{/^[XCV]$/.test(shortcut) ? (mac ? "⌘" : "Ctrl+") + shortcut : shortcut}</small>
              </Menu.Item>
            ))}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      {question && (
        <Confirm
          title={question.title}
          label={question.label}
          danger={question.danger}
          pending={false}
          // A context menu item that opened the dialog is gone by the time it closes.
          fallbackFocus=".wt-tree"
          onConfirm={() => {
            ask(undefined);
            question.accept();
          }}
          onClose={() => ask(undefined)}
        >
          <p>{question.detail}</p>
        </Confirm>
      )}
    </div>
  );
}
