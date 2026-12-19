# Working on Workspace Tree

Read [README.md](README.md) before changing behavior.

- Keep the three layers apart. `src/host` runs on the checkout's machine and owns the filesystem, Git and
  watching. `src/server.ts` only finds the folder for a scope and forwards the call: a thread's environment,
  which the thread must still own, or a project's default folder on the New thread screen. `src/ui` renders.
  `src/shared` holds the contract and path helpers all three import.
- Register Explorer on both screens with the same id: `experimental_tab` for threads and
  `experimental_newThreadPanelAction` for the New thread screen.
- Every path crosses the contract in `src/shared/contract.ts`, which rejects what `validPath` rejects. Give a
  new operation the same schema. Never retry a mutation; only reads are retried.
- Confirm before a drag move, a replace, Trash or a permanent delete. Replaced items go to Trash first.
- Keep the tree virtualized: row layout lives in `src/ui/viewport.ts` and `src/ui/tree.ts`, and stays free of
  React so `tests/explorer.test.ts` can cover it.
- Regenerate `material/icons.json` with `pnpm --filter bb-plugin-workspace-tree icons` after changing the pinned
  `material-icon-theme`. Keep the Seti, Material and VS Code notices with any change to bundled assets.
- Follow the [workspace rules](../../AGENTS.md) for checks, UI primitives and releases.
