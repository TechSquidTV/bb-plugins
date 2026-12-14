import type { PluginCommandContext, PluginCommandRegistration } from "@get-bb/plugin-sdk/app";
import { id } from "../../core/schema";
import { panelPath, activityPath } from "./routes";

/** Panel subPaths the palette opens. The search and review routes are owned by the panel router. */
const paletteTargets = {
  search: "search",
  review: activityPath({ projectId: null, outcome: "review" }),
} as const;

/** A host-supplied project id that is safe to use as one panel path segment, or null. */
function projectSegment(projectId: string | null): string | null {
  const parsed = id.safeParse(projectId);
  return parsed.success && !parsed.data.includes("/") ? parsed.data : null;
}

/** Scope create and catalog to the focused project when there is one, as the panel's own buttons do. */
function scoped(projectId: string | null, leaf: "new" | "catalog"): string {
  const project = projectSegment(projectId);
  return project ? `${project}/${leaf}` : leaf;
}

type PanelContext = Pick<PluginCommandContext, "projectId"> & {
  navigate: Pick<PluginCommandContext["navigate"], "toPluginPanel">;
};
function opener(subPath: (context: PanelContext) => string) {
  return (context: PanelContext) => {
    context.navigate.toPluginPanel(panelPath, { subPath: subPath(context) });
  };
}

/**
 * Palette rows for Foundry. The host palette lists static titles and owns matching,
 * so finding a trigger by name opens the panel's focused search instead of listing triggers here.
 * No default shortcuts: users bind them in Settings → Keyboard.
 */
export const paletteCommands = [
  { id: "find-trigger", title: "Foundry: Find trigger by name", run: opener(() => paletteTargets.search) },
  { id: "open-review-inbox", title: "Foundry: Open review inbox", run: opener(() => paletteTargets.review) },
  { id: "create-trigger", title: "Foundry: Create trigger", run: opener(({ projectId }) => scoped(projectId, "new")) },
  {
    id: "browse-catalog",
    title: "Foundry: Browse catalog",
    run: opener(({ projectId }) => scoped(projectId, "catalog")),
  },
] satisfies readonly PluginCommandRegistration[];
