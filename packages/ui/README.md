# bb-plugins-ui

Theme tokens and UI primitives shared by the plugins in this repository. Private: plugins list it as a
`workspace:*` devDependency and BB bundles the imported source.

- Import the stylesheet once, before the plugin's own rules: `@import "bb-plugins-ui/ui.css";`
- Put the `bbui` class on each root element the plugin renders. It defines the `--bbui-*` tokens, which map
  BB's theme variables with light and dark fallbacks. Dialogs carry the tokens themselves.
- `Button`, `Dialog`, `Confirm` and `Failure` come from `bb-plugins-ui`.

Add a primitive here once a second plugin needs it. Keep plugin-specific controls in the plugin.
