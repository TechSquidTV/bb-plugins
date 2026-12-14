# Working on Workspace Tree

Read [README.md](README.md) before changing behavior.

- Keep the three layers apart. `src/host` runs on the checkout's machine and owns the filesystem, Git and
  watching. `src/server.ts` only checks that the thread still owns the environment and forwards the call.
  `src/ui` renders. `src/shared` holds the contract and path helpers all three import.
- Every path crosses the contract in `src/shared/contract.ts`, which rejects what `validPath` rejects. Give a
  new operation the same schema. Never retry a mutation; only reads are retried.
- Confirm before a drag move, a replace, Trash or a permanent delete. Replaced items go to Trash first.
- Keep the tree virtualized: row layout lives in `src/ui/viewport.ts` and `src/ui/tree.ts`, and stays free of
  React so `tests/explorer.test.ts` can cover it.
- Regenerate `material/icons.json` with `pnpm --filter bb-plugin-workspace-tree icons` after changing the pinned
  `material-icon-theme`. Keep the Seti, Material and VS Code notices with any change to bundled assets.
- Follow the [workspace rules](../../AGENTS.md) for checks, UI primitives and releases.
