import { useEffect, useMemo } from "react";
import {
  definePluginApp,
  experimental_usePluginId as usePluginId,
  experimental_usePanelTabs as useTabs,
  type ExperimentalThreadTabProps,
  type PluginNewThreadPanelProps,
} from "@get-bb/plugin-sdk/app";
import { Explorer } from "./ui/explorer";
import { keyFor, filePath, revealPath } from "./ui/state";
import { validPath } from "./shared/paths";
import type { Scope } from "./shared/contract";

// BB unmounts inactive tabs. Observe file selections from the owning pane.
function TrackFile({ threadId, environment }: ExperimentalThreadTabProps) {
  const tabs = useTabs();
  const detail = tabs.tabs.find((t) => t.key === tabs.selectedKey)?.detail;
  const path = filePath(detail, environment?.id);
  const pluginId = usePluginId();
  const id = environment && pluginId + keyFor({ kind: "thread", threadId, environmentId: environment.id });
  useEffect(() => {
    if (!id || !path || !validPath(path)) return;
    revealPath(id, path);
  }, [path, id]);
  return null;
}

function Browse({ scope, empty }: { scope: Scope | undefined; empty: string }) {
  const pluginId = usePluginId();
  if (!scope) return <div className="bbui wt-empty">{empty}</div>;
  const id = pluginId + keyFor(scope);
  return <Explorer key={id} id={id} scope={scope} />;
}

function ThreadExplorer({ threadId, environment }: ExperimentalThreadTabProps) {
  const environmentId = environment?.id;
  const scope = useMemo(
    (): Scope | undefined => (environmentId ? { kind: "thread", threadId, environmentId } : undefined),
    [threadId, environmentId],
  );
  return <Browse scope={scope} empty="This thread has no checkout." />;
}

// The New thread screen has no checkout yet, so Explorer shows the selected project's folder.
function ProjectExplorer({ projectId }: PluginNewThreadPanelProps) {
  const scope = useMemo((): Scope | undefined => (projectId ? { kind: "project", projectId } : undefined), [projectId]);
  return <Browse scope={scope} empty="Choose a project to browse its files." />;
}

// Keep one id: on the New thread screen, bb resolves a reference to the thread tab to this action.
const explorer = { id: "explorer", title: "Explorer", icon: "Folder", layout: "flush" } as const;

export default definePluginApp((app) => {
  app.slots.experimental_threadHeaderRow({
    id: "track-file",
    component: TrackFile,
  });
  app.slots.experimental_tab({
    ...explorer,
    context: { kind: "thread" },
    availability: "action",
    component: ThreadExplorer,
  });
  app.slots.experimental_newThreadPanelAction({ ...explorer, component: ProjectExplorer });
});
