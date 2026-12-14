import manifest from "../package.json" with { type: "json" };

/** Changesets updates the manifest before BB bundles the CLI and OTLP exporter. */
export const VERSION = manifest.version;
