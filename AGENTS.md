# Working in this repository

- Keep plugins in `plugins/<name>` and private shared source in `packages/<name>`. Follow the
  [migration checklist](CONTRIBUTING.md#add-a-plugin) for new and migrated plugins.
- Update `.bb/plugins.json`, entry paths, npm `files`, assets and overview together. Every plugin's
  build script must be `bb plugin build`. Keep SDK and shim pins managed by `pnpm bb:types`.
- Use strict TypeScript throughout. Never use `any`. Avoid `unknown` where possible. Reuse existing
  types and helpers. Check the final design for duplication and unnecessary work.
- Lint enforces kebab-case file names, relative imports without extensions (CSS, JSON, shipped examples and
  scripts keep theirs) and `throw new Error`. Keep icons in `icons/` and marketplace screenshots in `screenshots/`.
- Build plugin UI on `packages/ui`: import its stylesheet once before the plugin's own, put `bbui` on each root
  element, and use its `--bbui-*` tokens, `Button`, `Dialog`, `Confirm` and `Failure` instead of local copies.
- Breaking changes are acceptable with an explicit warning. Do not add compatibility aliases or fallbacks.
- Run `pnpm check`, `pnpm build`, `pnpm bb:types:check` and `pnpm bb:publish:check`.
- Add a changeset per affected release, including consumers of changed private libraries. Let the
  release workflow handle publication.
- Use conventional commits with a scope when possible. Keep agent names out of branches and commits.
