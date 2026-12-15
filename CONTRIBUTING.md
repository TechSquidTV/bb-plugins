# Contributing

Each directory in `plugins/*` is an independently versioned npm plugin. Private libraries live in `packages/*`.
[.bb/plugins.json](.bb/plugins.json) indexes local installs. All plugins require BB 0.52 or later.

Use Node 22.19+ on the 22 line (CI uses Node 22) and pnpm 12.28.0. Run `pnpm install` from the root.
Scripts use the pinned local Vite+ and bb-app CLIs. No running BB server is required to build.

| Command | Purpose |
| --- | --- |
| `pnpm fmt` | Format with Oxfmt |
| `pnpm check` | Check formatting, then run `pnpm lint`, `pnpm typecheck`, `pnpm knip` and `pnpm test` |
| `pnpm build` | Run cached workspace builds in dependency order via `vp run -r --cache build` |
| `pnpm bb:types` | Update SDK and declared runtime shim type pins, then run `pnpm install` |
| `pnpm bb:types:check` | Check pins against the local BB CLI |
| `pnpm bb:publish:check` | Validate listings and package contents after building |

## Add a plugin

1. Move an existing plugin to `plugins/notes`, or run `pnpm exec bb plugin new notes` at the root and move
   `bb-plugin-notes` there. Drop scaffold-local lockfiles and installed modules. Keep the npm name and BB identity
   stable when migrating. BB 0.52.0 generates `engines.bb: >=0.52` and `engines.bbPluginSdk: >=0.6.255`.
2. Move entries under `src/` and update `bb.server`, `bb.app` and `bb.host` for the surfaces provided.
   Keep relative imports and aliases aligned. Set `"scripts": { "build": "bb plugin build" }`.
   Extend `../../tsconfig.base.json` and include `src` and `tests`. Keep the SDK and BB-managed shim
   versions literal. Use `catalog:` for shared tools and dependencies. Remove unused starter dependencies.
3. Add `{ "name": "notes", "source": "./plugins/notes" }` to the collection's `plugins` array.
   Set a public npm name, `"version": "0.0.0"`, `"license": "MIT"`, repository URL and repository directory.
   Add the MIT license with the plugin's copyright notice. Include
   `"files": ["dist", "src", "LICENSE", "PLUGIN_OVERVIEW.md", "icons", "screenshots", "skills"]`, adjusting paths for actual assets.
   Always ship `src`: BB refuses to install a package whose `bb.server`, `bb.app` or `bb.host` file is missing.
   Keep the `bb-plugin` keyword for marketplace discovery and fill out branding, description and marketplace category.
4. Run `pnpm install`, `pnpm bb:types` and reinstall if pins change. Put tests in `tests/**/*.test.{ts,tsx}`
   and import test APIs from `vite-plus/test`. Each plugin resolves its own SDK Vitest global setup and can add a local `tests/setup.ts`.
   Run the CI commands below, then try `bb plugin install path:. --plugin notes` from the root.

```sh
pnpm check
pnpm build
pnpm bb:types:check
pnpm bb:publish:check
```

## Shared code and distribution

Give each library a unique name, version, `private: true`, a tsconfig extending the base, and an export
such as `"./src/index.ts"`. Reference it as a `workspace:*` **devDependency** of an npm plugin so consumers
never need the private package. BB bundles imported source. If a library needs a compiled output, give it a
`build` script (for example `vp pack`) and keep types available before the build. Vite+ orders recursive
builds using workspace links. Only BB produces plugin JS, runtime shims, styles and `dist/*.meta.json`.

**GitHub tag distribution requires a self-contained package.json and tsconfig.json.** Remove root config
references and workspace or catalog runtime dependencies. Git builds must resolve build inputs without
devDependencies. Keep the SDK in the dependency field selected by `bb plugin types`.

## CI and dependency updates

PRs and merge queues run the same checks that gate releases on main. CI regenerates plugin icons
and fails if tracked assets change. Run `pnpm -r --if-present run icons` to reproduce that step.

Enable the Renovate GitHub App for this repository. [Renovate](renovate.json) checks the pnpm catalog,
package manifests and pinned GitHub Actions. Updates require review. Approve BB CLI updates on the
Dependency Dashboard, then run `pnpm bb:types` and `pnpm install` on the update branch. Keep SDK and
runtime shim versions under BB's control. Update the Node 22 policy alongside CI and the root engines.
Include changesets for plugins affected by dependency updates, including bundled transitive changes.

## Releases

Each plugin starts at `0.0.0` with a minor changeset for its first independent release at `0.1.0`.
The standalone repositories' version histories do not carry over.

**Foundry is held back from npm.** It is `private`, has no changeset, is left out of `pnpm bb:publish:check`
and is listed as unreleased in `workspace.test.ts`. To release it, undo all four and add a minor changeset.

**Breaking changes for standalone installs.** Switch installation sources explicitly. Foundry replaces Triggers with a separate plugin ID and storage. No data, credentials, grants or cursors transfer. Pause overlapping schedules and webhook delivery before switching. Reconfigure consumers and approve one replacement at a time. The other plugins retain their IDs.
Foundry requires [schema 2](plugins/foundry/docs/data.md). Its template catalog starts at version 1,
so recreate any pinned links from the current catalog. Sentry Traces does not import older queue formats.

Run `pnpm changeset` and select each affected plugin, including plugins that bundle a changed library.
Commit the changeset with the code. On main, Changesets opens a version PR via `pnpm version-packages`.
When no changesets remain and there are unpublished public versions, a separate publish job runs
`pnpm release:check` and publishes through npm trusted publishing (GitHub Actions OIDC) with provenance.
Only the publish job has `id-token: write`. The local `pnpm release` command
also builds, checks and publishes. Even a new package without a changeset can publish on main.

Allow Actions to open PRs. No npm secret is required in GitHub. Set up each new package once.

1. npm requires an existing package for [trusted publishing](https://docs.npmjs.com/cli/commands/npm-trust/).
   Before merging the first version PR, check out that PR, run `pnpm install --frozen-lockfile`,
   `pnpm check` and `pnpm release:check`, then inspect the versioned tarball from
   `pnpm --filter ./plugins/notes pack` (substitute the plugin directory).
2. Publish that tarball interactively with maintainer authentication and 2FA for the first release.
   Changesets skips versions already on npm.
3. Before the next release, configure the package's [GitHub Actions trusted publisher](https://docs.npmjs.com/trusted-publishers/)
   with owner `techsquidtv`, repository `bb-plugins`, workflow filename `release.yml` and no environment.
   Choose direct publishing and complete the first OIDC publish within npm's validation window.
