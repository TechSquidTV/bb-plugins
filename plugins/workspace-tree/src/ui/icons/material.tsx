import { fileIcon } from "./lookup";
import icons from "../../../material/icons.json" with { type: "json" };
import { nameOf } from "../../shared/paths";
const names = new Map(Object.entries(icons.fileNames));
const extensions = new Map(Object.entries(icons.fileExtensions));
const folders = new Map(Object.entries(icons.folderNames));
const opened = new Map(Object.entries(icons.folderNamesExpanded));
const urls = new Map(Object.entries(icons.icons));
export default function Material({ path, folder, expanded }: { path: string; folder: boolean; expanded: boolean }) {
  const name = nameOf(path).toLowerCase();
  const id = folder
    ? expanded
      ? (opened.get(name) ?? "folder-open")
      : (folders.get(name) ?? "folder")
    : fileIcon(name, names, extensions).id;
  return <img width={16} height={16} src={urls.get(id ?? "file")} alt="" draggable={false} />;
}
