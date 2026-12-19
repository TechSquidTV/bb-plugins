import { loadPluginApp } from "@get-bb/plugin-sdk/testing/app";
import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import app from "../src/app";

test("Explorer is a panel action on threads and on the New thread screen, under one id", async () => {
  const { tabs, newThreadPanelActions } = await loadPluginApp(app);
  const shown = (r: { id: string; title: string; icon?: string; layout?: string }) => [r.id, r.title, r.icon, r.layout];
  assert.deepEqual(
    tabs.map((tab) => [...shown(tab), tab.context.kind, tab.availability]),
    [["explorer", "Explorer", "Folder", "flush", "thread", "action"]],
  );
  assert.deepEqual(newThreadPanelActions.map(shown), [["explorer", "Explorer", "Folder", "flush"]]);
});
