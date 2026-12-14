// BB deploys the app without node_modules. Keep the SVG payload in a lazy chunk.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import theme from "material-icon-theme/dist/material-icons.json" with { type: "json" };

const manifest = import.meta.resolve("material-icon-theme/dist/material-icons.json");
const { fileNames, fileExtensions, folderNames, folderNamesExpanded } = theme;
const maps = { fileNames, fileExtensions, folderNames, folderNamesExpanded };
const definitions = new Map(Object.entries(theme.iconDefinitions));
const names = new Set(["file", "folder", "folder-open", ...Object.values(maps).flatMap((map) => Object.values(map))]);
const icons = Object.fromEntries(
  [...names].sort().map((id) => {
    const definition = definitions.get(id);
    if (!definition) throw new Error("Missing Material icon " + id);
    const svg = readFileSync(new URL(definition.iconPath, manifest));
    return [id, "data:image/svg+xml;base64," + svg.toString("base64")];
  }),
);
writeFileSync("material/icons.json", JSON.stringify({ ...maps, icons }) + "\n");
copyFileSync(fileURLToPath(new URL("../LICENSE", manifest)), "material/LICENSE");
