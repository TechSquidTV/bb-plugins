import {
  WorkerContext,
  WorkerInfo,
  ThreadOverlay,
  selectThread,
  useApprovalBadge,
  useWorkerVisible,
} from "./ui/workers/threads";
import { WorkerBanner } from "./ui/workers/run";
import { definePluginApp } from "@get-bb/plugin-sdk/app";
// Shared tokens and rules load first, so feature stylesheets build on them.
import "./ui/shared/shared.css";
import { paletteCommands } from "./ui/data/palette";
import { Panel, PanelHeader } from "./ui/triggers/panel";
import { panelPath } from "./ui/data/routes";
import { Settings } from "./ui/settings/settings";

export default definePluginApp((app) => {
  app.composer.customize({ id: "workers", scopes: ["thread"], banners: [{ id: "worker", component: WorkerBanner }] });
  app.slots.experimental_threadAction({
    id: "run-worker",
    title: "Run worker",
    icon: "foundry/factory",
    group: "foundry",
    item: ({ thread }) =>
      thread.archivedAt !== null || thread.isHidden
        ? null
        : {
            label: "Run worker",
            icon: "foundry/factory",
            run: () =>
              selectThread({
                threadId: thread.id,
                projectId: thread.projectId,
                environmentId: thread.environment?.id ?? null,
              }),
          },
  });
  app.slots.experimental_appOverlay({ id: "run-worker", component: ThreadOverlay });
  app.slots.experimental_threadInfoRow({ id: "worker", group: "foundry", component: WorkerInfo });
  app.slots.experimental_threadContextSegment({
    id: "worker",
    title: "Foundry worker",
    group: "foundry",
    useVisible: useWorkerVisible,
    summary: WorkerContext,
  });
  app.slots.navPanel({
    experimental_useBadge: useApprovalBadge,
    id: "foundry",
    path: panelPath,
    title: "Foundry",
    icon: "foundry/factory",
    component: Panel,
    headerContent: PanelHeader,
  });
  app.slots.settingsSection({ id: "foundry", component: Settings });
  for (const command of paletteCommands) app.commands.register(command);
});
