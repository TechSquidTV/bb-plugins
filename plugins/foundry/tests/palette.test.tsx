import { paletteCommands } from "../src/ui/data/palette";
import type { BbNavigate } from "@get-bb/plugin-sdk/app";
import { loadPluginApp } from "@get-bb/plugin-sdk/testing/app";
import { expect, it } from "vite-plus/test";
import app from "../src/app";
import { panelPath } from "../src/ui/data/routes";

const { commands } = await loadPluginApp(app);

type Opened = Parameters<BbNavigate["toPluginPanel"]>;

/** Commands only read navigate and projectId; the rest of the context is host-owned. */
function context(projectId: string | null) {
  const opened: Opened[] = [];
  const navigate: Pick<BbNavigate, "toPluginPanel"> = {
    toPluginPanel: (...args) => {
      opened.push(args);
    },
  };
  return { opened, value: { navigate, projectId } };
}

async function run(commandId: string, projectId: string | null) {
  const command = paletteCommands.find(({ id }) => id === commandId);
  if (!command) throw new Error(`Missing command ${commandId}`);
  const { opened, value } = context(projectId);
  expect(commands).toContainEqual(expect.objectContaining(command));
  command.run(value);
  return opened;
}

it("registers self-identifying palette commands without default shortcuts", () => {
  expect(commands.map(({ id, title }) => [id, title])).toEqual([
    ["find-trigger", "Foundry: Find trigger by name"],
    ["open-review-inbox", "Foundry: Open review inbox"],
    ["create-trigger", "Foundry: Create trigger"],
    ["browse-catalog", "Foundry: Browse catalog"],
  ]);
  expect(commands.every(({ defaultShortcut }) => defaultShortcut === undefined)).toBe(true);
});

it("opens focused search and the review inbox through SDK navigation", async () => {
  expect(await run("find-trigger", "proj_demo")).toEqual([[panelPath, { subPath: "search" }]]);
  expect(await run("open-review-inbox", null)).toEqual([[panelPath, { subPath: "activity/review" }]]);
});

it("scopes create and catalog to the focused project", async () => {
  expect(await run("create-trigger", "proj_demo")).toEqual([[panelPath, { subPath: "proj_demo/new" }]]);
  expect(await run("browse-catalog", "proj_demo")).toEqual([[panelPath, { subPath: "proj_demo/catalog" }]]);
});

it("falls back to the global panel without a usable project", async () => {
  expect(await run("create-trigger", null)).toEqual([[panelPath, { subPath: "new" }]]);
  expect(await run("browse-catalog", "a/b")).toEqual([[panelPath, { subPath: "catalog" }]]);
  expect(await run("browse-catalog", "")).toEqual([[panelPath, { subPath: "catalog" }]]);
});
