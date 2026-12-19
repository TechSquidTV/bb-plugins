# Workspace Tree for BB

Open a thread, click **+** on the right tab strip and choose **Explorer**. On the New thread screen, **Explorer** sits under **Actions** in the right panel next to **Open browser** and **Start terminal**, and shows the selected project's folder before the thread has a checkout. Select a file to open it with BB's configured opener. Use the toolbar to create a file or folder, reveal the last active file, refresh, or collapse all folders.

Use the palette button to switch between Seti, Material and BB icons. The choice applies to this BB client. Sticky folders keep up to four ancestors visible as you scroll. Indentation guides show how items nest.

[Explorer screenshot](screenshots/explorer.png) · [Material icons and context menu](screenshots/material-menu.png)

## Install

```sh
bb plugin install npm:bb-plugin-workspace-tree
```

To run a local build instead, from the monorepo root with Node 22.19+, pnpm, Git and BB 0.52 or newer, run

```sh
pnpm install
pnpm check
pnpm build
bb plugin install path:. --plugin workspace-tree
```

Keep the checkout in place while installed. After changes, run `pnpm build && bb plugin reload workspace-tree`.
For watch mode, run `bb plugin dev` inside `plugins/workspace-tree`. Remove it with `bb plugin uninstall workspace-tree`.

Built for BB 0.52.0 and the pinned `@get-bb/plugin-sdk` 0.6.255. The tab, header row, panel hooks, file navigation and host worker interfaces are experimental. **A future BB SDK update may break these integrations.** Check the installed SDK declarations and run the tests before upgrading. This is a local, full-trust plugin. BB loads its server code and deploys the bundled host entry to the checkout's enrolled machine on demand. Git and Trash commands must be available there.

## Controls

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Navigate, expand, collapse | Arrows, Home, End, Page Up/Down | Same |
| Find in visible names | Type, pause to reset | Same |
| Select range | Shift + click or arrows | Same |
| Toggle selection | ⌘ + click | Ctrl + click |
| Open file | Click, Space, ⌘↓ | Click, Space, Enter |
| Rename | Return | F2 |
| Cut / copy / paste | ⌘ X / C / V | Ctrl X / C / V |
| Move / copy by dragging | Drag / Option-drag | Drag / Ctrl-drag |
| Trash | ⌘ Backspace or Delete | Delete |
| Permanent delete | ⌘ Option Backspace | Shift Delete |

Right-click a selection for bulk actions. **Copy Path** and **Copy Relative Path** put one path per line on the text clipboard using the checkout host’s path separators. A remote absolute path refers to the remote machine. Right-click a segment of a compact folder path to target that directory. New files and folders can include intermediate directories separated by `/`. Enter commits and Escape cancels. Copy collisions use `name copy.ext`, then `name copy 2.ext`. Rename and create reject occupied names. Moves ask before replacing existing paths and send replaced items to Trash first. Trash and permanent deletion check all selected sources before removing the first item. Multi-item operations are sequential. If a host operation fails partway, Explorer stops, follows the items that already finished and reports how many did. If a replaced item was already sent to Trash, the message names it so you can restore it.

**Permanent deletion cannot be undone.** Trash uses macOS `/usr/bin/trash` (macOS 15 and later) or Finder on earlier releases, which asks once for Automation access, Windows PowerShell and the Recycle Bin, or `gio trash` on Linux. Failure is reported without retrying as permanent deletion.

Git badges include M modified, A added, U untracked, R renamed and ! conflicted. Ignored paths are muted. Parent dots include changes in collapsed subtrees, including deletions. A deleted file has no row of its own.

## Workspace preferences

Matching `files.exclude` rules hide rows. This never removes the underlying files. The Explorer reads the checkout root’s `.vscode/settings.json` automatically, including comments and trailing commas. One configuration looks like this.

```jsonc
{
  "files.exclude": {
    "**/node_modules": true,
    "**/dist": true,
    "**/*.js": { "when": "$(basename).ts" }
  },
  "explorer.compactFolders": false,
  "explorer.sortOrder": "type",
  "explorer.sortOrderLexicographicOptions": "default"
}
```

Sort orders are `default` (folders first), `filesFirst`, `mixed`, `type` and `modified` (newest files first). Name comparisons support `default`, `upper`, `lower` and `unicode`. Exclusions accept root-relative glob patterns, boolean values and sibling checks. This is a subset of VS Code settings. It uses minimatch, skips symlinked settings and files over 1 MiB, and does not merge user or multi-root settings. Git decorations are computed before filtering, so hidden changes can still mark their parent folder.

## Design and limits

- `src/server.ts` verifies the thread's environment on every request, reads its path and host ID via the BB SDK, and routes a validated request to `src/host.ts`. On the New thread screen it reads the project's default folder and host instead, and files open from that machine by absolute path. The browser cannot choose an absolute root or machine. No environment or project folder means no tree. Directory symlinks are leaves. The tree excludes Git metadata and names containing backslashes. Workspace validation is not a security sandbox against concurrent filesystem changes.
- `src/host/filesystem.ts` reads expanded directories and probes closed folders only far enough to discover compact chains. It uses Git porcelain v1 with NUL delimiters, scoped to the checkout, and sends only visible decorations. The host shares native BB watches across panels in an environment, including a separate Git metadata watch for linked worktrees. Coalesced signals trigger a fresh read. Mounted panels reconcile every 40 seconds or poll every 2.5 seconds if watching is unavailable. Unused watches expire after 90 seconds. Git output is limited to 32 MiB and 15 seconds. Nested repositories are not scanned independently. Virtualization bounds mounted rows to the viewport, overscan, sticky ancestors and focus or edit targets. The host still lists expanded directories and the client holds that snapshot.
- BB's `experimental_openFilePreview` accepts a target, location and optional opener. It exposes no pin, transient preview replacement or preserve-focus flag. Click, double-click and keyboard opens therefore follow BB's tab policy. Opening a file can replace the visible Explorer pane. The plugin never closes potentially edited tabs to imitate preview replacement.
- BB unmounts inactive panel tabs. A null-rendering `experimental_threadHeaderRow` follows `experimental_usePanelTabs` for native files and workspace file-opener tabs exposing path and source in their params, including Monaco. Other plugin tabs with opaque params and external applications expose no active workspace path. Reveal follows the last observable file. The New thread screen has no header row, so there Explorer reveals only the files it opened. Expansion, selection, focus, last file and scroll position are saved in client local storage by plugin, thread and environment, or by project on the New thread screen. File paths can remain on this device after a thread closes. The file clipboard stays in memory and pending cuts never persist across restarts. External renames are treated as removal and addition.
- BB's clipboard writer accepts text and HTML, not native file lists. File cut/copy/paste and drag-and-drop are internal to this Explorer. There is no OS file import, cross-checkout paste, undo stack, or separate editor group. Those are implementation limits. The host needs filesystem access and a functioning desktop Trash service for recoverable deletes.

## Verification

`pnpm test` creates disposable repositories, two real worktrees and an unresolved merge in a temporary directory. It checks status parsing and refresh after a branch switch, compact probing, ordering, selection reconciliation, opener routing, path validation, collision preflight and mutation behavior. It does not touch the active checkout or send items to the system Trash.

For a live smoke test use a disposable BB checkout. Open Explorer through New tab, expand a compact chain, type a prefix, Shift-select two rows, right-click, copy and paste. Rename a copy, create a file, open it, return to Explorer, drag a copy into a folder and trash it. Change Git state externally and wait for refresh. Switch to another thread with a different checkout and back. Check the selected path, expanded folders and Git colors independently.

## Upstream reference

Pinned [microsoft/vscode at 95eb928f220c6d1a7cec3ebb0d1a942f67ec1597](https://github.com/microsoft/vscode/tree/95eb928f220c6d1a7cec3ebb0d1a942f67ec1597). The adapted portions in [upstream.ts](src/host/upstream.ts) retain Microsoft's copyright and [MIT license](VSCode-LICENSE.txt).

| Source path under that commit | Use |
| --- | --- |
| `src/vs/base/common/comparers.ts` | Adapted numeric, base-sensitive file comparison and tie break |
| `src/vs/workbench/contrib/files/browser/fileActions.ts` | Adapted simple branch of incrementFileName |
| `src/vs/workbench/contrib/files/browser/views/explorerView.ts`, `explorerViewer.ts` | Selection, sort, compression, drag behavior |
| `src/vs/workbench/contrib/files/common/explorerModel.ts` | Lazy resolution and reconciliation |
| `src/vs/workbench/contrib/files/browser/fileActions.contribution.ts` | Platform shortcuts |
| `src/vs/workbench/contrib/files/test/browser/explorerModel.test.ts`, `explorerView.test.ts`, `fileActions.test.ts` | Regression scenarios |
| `extensions/git/src/repository.ts`, `decorationProvider.ts` | Status letters and decoration behavior |

Monaco's public editor API does not provide the workbench Explorer. The VS Code workbench integration packages bring service overrides and a separate workbench lifecycle. This plugin uses the two small isolated ports, BB's actual editor and icons, Lucide toolbar glyphs and Radix context menus. To update the ports, compare the functions and upstream tests at the new revision, update the pin and notices, then rerun the fixture tests.

## File-type icons

The Explorer bundles VS Code's Seti icon theme locally. File names take precedence over compound extensions and language associations. For example, README.md gets the information icon, test.ts suffixes get the test icon, and .tsx gets React. BB does not expose a language ID for every unopened file, so [glyph.ts](src/ui/icons/glyph.ts) maps common extensions to Seti language IDs. Unknown files use the Seti default. File colors remain independent of Git decoration colors. Folders and links use BB icons.

The pinned Microsoft VS Code revision above supplies `extensions/theme-seti/icons/vs-seti-icon-theme.json` (stored as [theme.json](seti/theme.json)) and `extensions/theme-seti/icons/seti.woff` (embedded as a data URL in [font.css](seti/font.css)). See the [Seti UI third-party notices](seti/ThirdPartyNotices.txt) and [Microsoft license](VSCode-LICENSE.txt).

The Material option lazy-loads a bundled set of SVG data URLs derived from `material-icon-theme` 5.41.0. To regenerate the asset after updating the pinned dependency, run `pnpm --filter bb-plugin-workspace-tree icons` from the monorepo root. See [Material license](material/LICENSE) and [other dependency notices](THIRD_PARTY_NOTICES.txt).

## Distribution

The monorepo manages independent releases with Changesets. Run `pnpm build` and `pnpm bb:publish:check`
from the root. To inspect the npm package locally, run `pnpm --filter bb-plugin-workspace-tree pack`.
It includes BB metadata, JS chunks, CSS, screenshots, overview and license notices. Source maps stay local.
