import { useEffect } from "react";
import {
  definePluginApp,
  experimental_usePluginId as usePluginId,
  experimental_usePanelTabs as useTabs,
  type ExperimentalThreadTabProps,
} from "@get-bb/plugin-sdk/app";
import { Explorer } from "./ui/explorer";
import { keyFor, filePath, revealPath } from "./ui/state";
import { validPath } from "./shared/paths";

// BB unmounts inactive tabs. Observe file selections from the owning pane.
function TrackFile({ threadId, environment }: ExperimentalThreadTabProps) {
  const tabs = useTabs();
  const detail = tabs.tabs.find((t) => t.key === tabs.selectedKey)?.detail;
  const path = filePath(detail, environment?.id);
  const pluginId = usePluginId();
  const id = environment && pluginId + keyFor(threadId, environment.id);
  useEffect(() => {
    if (!id || !path || !validPath(path)) return;
    revealPath(id, path);
  }, [path, id]);
  return null;
}

export default definePluginApp((app) => {
  app.slots.experimental_threadHeaderRow({
    id: "track-file",
    component: TrackFile,
  });
  app.slots.experimental_tab({
    id: "explorer",
    title: "Explorer",
    icon: "Folder",
    layout: "flush",
    context: { kind: "thread" },
    availability: "action",
    component: ({ threadId, environment }: ExperimentalThreadTabProps) => {
      const pluginId = usePluginId();
      if (!environment) return <div className="bbui wt-empty">This thread has no checkout.</div>;
      const id = pluginId + keyFor(threadId, environment.id);
      return <Explorer key={id} id={id} threadId={threadId} environmentId={environment.id} />;
    },
  });
});
