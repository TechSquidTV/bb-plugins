import { lazy, Suspense } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import type { Entry } from "../../shared/contract";
import type { Theme } from "../state";
import { fileGlyph } from "./glyph";
import "../../../seti/font.css";

const Material = lazy(() => import("./material"));

export function TreeIcon({ entry, theme, expanded }: { entry: Entry; theme: Theme; expanded: boolean }) {
  const { path, folder, link } = entry;
  if (link) return <Icon name="Link" />;
  if (theme === "Material")
    return (
      <Suspense fallback={<Icon name={folder ? "Folder" : "FileText"} />}>
        <Material path={path} folder={folder} expanded={expanded} />
      </Suspense>
    );
  if (folder) return <Icon name={expanded ? "FolderOpen" : "Folder"} />;
  if (theme === "BB") return <Icon name="FileText" />;
  const glyph = fileGlyph(path);
  return (
    <span className="wt-glyph" aria-hidden="true" style={{ color: glyph.color }}>
      {glyph.character}
    </span>
  );
}
