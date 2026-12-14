import { useBbContext, useBbNavigate, type PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import { z } from "zod";
import { findEntry, templatePin, type TemplatePin } from "../../core/catalog";
import { id } from "../../core/schema";
import { feedFilter, type FeedFilter } from "../../core/views";
import { isIntegration, type IntegrationId } from "../integrations/registry";
import { useProjects } from "./queries";

export const panelPath = "manage";
const view = z.enum(["activity", "subscribers", "edit", "test", "duplicate"]);
export function activityPath({ projectId, outcome, type }: FeedFilter) {
  return [projectId, "activity", type || outcome !== "all" ? outcome : null, type].filter(Boolean).join("/");
}

export function integrationsPath(projectId?: string | null, provider?: IntegrationId) {
  return [projectId, "catalog", "integrations", provider].filter(Boolean).join("/");
}

export type Route =
  | { kind: "workers"; projectId: string | null; template?: string }
  | { kind: "integrations"; projectId: string | null; provider: IntegrationId | null }
  | ({ kind: "feed" } & FeedFilter)
  | { kind: "catalog"; projectId: string | null; pin: TemplatePin | null }
  | { kind: "list" | "new" | "agent"; projectId: string | null; focusSearch?: boolean }
  | { kind: "detail"; projectId: string; triggerId: string; view: z.infer<typeof view> };

export function parseRoute(subPath: string): Route | null {
  if (subPath === "search") return { kind: "list", projectId: null, focusSearch: true };
  if (!subPath) return { kind: "workers", projectId: null };
  if (subPath === "automations") return { kind: "list", projectId: null };
  const library = /^library\/([a-z-]+)$/.exec(subPath);
  if (library?.[1]) return { kind: "workers", projectId: null, template: library[1] };
  const match = /^workers(?:\/([a-zA-Z0-9_-]+))?$/.exec(subPath);
  if (match) return { kind: "workers", projectId: match[1] ?? null };
  if (subPath === "new" || subPath === "agent") return { kind: subPath, projectId: null };
  try {
    const parts = subPath.split("/");
    if (parts[0] === "activity" || parts[1] === "activity") {
      const projectId = parts[0] === "activity" ? null : parts.shift();
      if (parts.length > 3 || (projectId && decodeURIComponent(projectId).includes("/"))) return null;
      const [, outcome = "all", type] = parts;
      return { kind: "feed", ...feedFilter.parse({ projectId, outcome, ...(type !== undefined && { type }) }) };
    }
    if (parts[0] === "catalog" || parts[1] === "catalog") {
      const projectId = parts[0] === "catalog" ? null : id.parse(parts.shift());
      const [, templateId, version] = parts;
      if (templateId === "integrations") {
        if (parts.length === 2) return { kind: "integrations", projectId, provider: null };
        return parts.length === 3 && version && isIntegration(version)
          ? { kind: "integrations", projectId, provider: version }
          : null;
      }
      if (parts.length === 1) return { kind: "catalog", projectId, pin: null };
      if (parts.length !== 3 || !version || !/^[1-9][0-9]*$/.test(version)) return null;
      return { kind: "catalog", projectId, pin: templatePin.parse({ id: templateId, version: Number(version) }) };
    }
    const global = subPath.startsWith("all/");
    const [project, trigger, tab, ...extra] = (global ? parts.slice(1) : parts).map(decodeURIComponent);
    const projectId = id.safeParse(project);
    if (!projectId.success || projectId.data.includes("/") || extra.length) return null;
    if (!global && trigger === undefined) return { kind: "list", projectId: projectId.data };
    if (!global && trigger === "new" && tab === undefined) return { kind: "new", projectId: projectId.data };
    const triggerId = id.startsWith("trg_").safeParse(trigger);
    const parsedView = view.safeParse(tab ?? "activity");
    if (!triggerId.success || triggerId.data.includes("/") || !parsedView.success) return null;
    return { kind: "detail", projectId: projectId.data, triggerId: triggerId.data, view: parsedView.data };
  } catch {
    return null;
  }
}

export function usePanelRoute({ subPath }: PluginNavPanelProps, intercept?: (next: string) => boolean) {
  const context = useBbContext();
  const navigate = useBbNavigate();
  const route = parseRoute(subPath);
  const entry = route?.kind === "catalog" && route.pin ? findEntry(route.pin) : undefined;
  const projects = useProjects(true);
  const filter = subPath.startsWith("all/") ? null : (route?.projectId ?? null);
  const project = projects.data?.find(({ id }) => id === route?.projectId);
  const defaultProject = projects.data?.find(({ id }) => id === (filter ?? context.projectId));

  function open(path: string, replace = false) {
    if (!replace && intercept?.(path)) return;
    navigate.toPluginPanel(panelPath, { subPath: path, replace });
  }

  function openDetail(id: string, suffix: string, replace = false) {
    open((filter ? "" : "all/") + id + "/" + suffix, replace);
  }

  return {
    route,
    entry,
    filter,
    project,
    defaultProject,
    projects,
    navigate,
    open,
    openDetail,
    catalogPath: filter ? filter + "/catalog" : "catalog",
    newPath: filter ? filter + "/new" : "new",
  };
}
