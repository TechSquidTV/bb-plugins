// @vitest-environment happy-dom
import type { PluginSettingsSectionProps } from "@get-bb/plugin-sdk/app";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vite-plus/test";
import app from "../src/app";
import { managementContract } from "../src/management-contract";
import { type ManagementHandlers as Handlers } from "./rpc";
import { queries, type Result } from "../src/ui/data/queries";
import { parseRoute } from "../src/ui/data/routes";
import { recipient } from "./fixtures";
import {
  panel,
  Header,
  Panel,
  settings,
  projectId,
  trigger,
  detail,
  access,
  summary,
  sdk,
  defaultRpc,
  empty,
  path,
  pick,
  projectPage,
  resetPanel,
} from "./panel-fixture";

afterEach(resetPanel);

it("registers one panel with the factory icon and a separate settings section with validated project, trigger and tab routes", async () => {
  expect((await loadPluginApp(app)).navPanels).toHaveLength(1);
  expect(panel).toMatchObject({ icon: "foundry/factory", path: "manage" });
  expect(panel.experimental_sidebar).toBeUndefined();
  expect(settings.id).toBe("foundry");
  expect(parseRoute(path + "/subscribers")).toEqual({
    kind: "detail",
    projectId,
    triggerId: trigger.id,
    view: "subscribers",
  });
  expect(parseRoute("proj_demo/%ZZ/activity")).toBeNull();
  expect(parseRoute("proj_demo/trg_demo/unsupported")).toBeNull();
});

it("opens globally even with BB context and moves project selection out of the header", async () => {
  const rpc: Partial<Handlers> = { "manage.list": () => ({ ...empty, paused: false, projectEmpty: true }) };
  const slot = projectPage("automations", rpc, projectId);
  await slot.findByText("Connect events to your work");
  expect(slot.inspection.rpcCalls.find((call) => call.method === "manage.list")).toMatchObject({
    method: "manage.list",
    input: { projectId: null },
  });
  expect(slot.inspection.navigateCalls).toHaveLength(0);
  fireEvent.click(slot.getByRole("button", { name: "New trigger" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: "new" } });
  slot.lifecycle.rerender(<Panel subPath="new" />);
  expect(await slot.findByRole("combobox", { name: "Project" })).toHaveProperty("value", "Demo");
  slot.unmount();
  const header = renderSlot({ component: Header }, { subPath: "automations" }, { sdk });
  expect(header.queryByRole("combobox")).toBeNull();
  expect(header.queryByRole("button", { name: "New trigger" })).toBeNull();
  header.lifecycle.rerender(<Header subPath={path} />);
  fireEvent.click(header.getByRole("button", { name: "New trigger" }));
  expect(header.inspection.navigateCalls.at(-1)).toMatchObject({
    method: "toPluginPanel",
    path: "manage",
    options: { subPath: projectId + "/new" },
  });
});

it("asks for a project before opening the unsent agent composer", async () => {
  const slot = projectPage("automations", { "manage.list": () => ({ ...empty, paused: false, projectEmpty: true }) });
  fireEvent.click(await slot.findByRole("button", { name: "Create with agent" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: "agent" } });
  slot.lifecycle.rerender(<Panel subPath="agent" />);
  const submit = await slot.findByRole("button", { name: "Open composer" });
  expect(submit).toHaveProperty("disabled", true);
  pick(slot.getByRole("combobox", { name: "Project" }), "Other");
  fireEvent.click(submit);
  const composer = slot.inspection.navigateCalls.at(-1);
  expect(composer).toMatchObject({ method: "toCompose", options: { projectId: "proj_other", focusPrompt: true } });
  expect(composer?.method === "toCompose" && composer.options?.initialPrompt).toContain("Foundry skill");
});

it("groups same-name triggers, retains global navigation and scopes the detail to its owner", async () => {
  const other = { ...trigger, projectId: "proj_other", id: "trg_other" };
  const slot = projectPage("automations", {
    "manage.list": () => ({ ...empty, items: [summary, { ...summary, ...other }], paused: false, projectEmpty: false }),
    "manage.detail": () => ({ ...detail, trigger: other, subscriptions: [] }),
    "manage.activity": () => empty,
  });
  await slot.findByRole("heading", { name: "Demo" });
  expect(slot.getByRole("heading", { name: "Other" })).toBeDefined();
  const filter = slot.getByRole("combobox", { name: "Filter by project" });
  expect(filter).toHaveProperty("value", "All projects");
  const second = slot.getAllByRole("button", { name: /watch-codex/ })[1];
  if (!second) throw new Error("Missing second project");
  fireEvent.click(second);
  const selected = "all/proj_other/trg_other/activity";
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: selected } });
  slot.lifecycle.rerender(<Panel subPath={selected} />);
  await within(slot.getByRole("region", { name: "Trigger detail" })).findByText("Other");
  expect(slot.inspection.rpcCalls).toContainEqual({
    method: "manage.detail",
    input: { projectId: other.projectId, triggerId: other.id },
  });
  fireEvent.click(slot.getByRole("button", { name: "Subscribers (0)" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({
    options: { subPath: "all/proj_other/trg_other/subscribers" },
  });
  expect(slot.queryByRole("region", { name: "Trigger list" })).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Back to Automations" }));
  slot.lifecycle.rerender(<Panel subPath="automations" />);
  const restored = slot.getAllByRole("button", { name: /watch-codex/ })[1];
  expect(restored?.getAttribute("aria-current")).toBe("true");
  expect(document.activeElement).toBe(restored);
  pick(slot.getByRole("combobox", { name: "Filter by project" }), "Demo");
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: projectId } });
});

it("requires an explicit draft project without context and opens the saved trigger in All projects", async () => {
  const slot = projectPage("new", {
    "manage.list": () => ({ ...empty, projectEmpty: true, paused: false }),
    "manage.create": ({ name, projectId }) => ({ ...trigger, name, projectId, enabled: false }),
  });
  const submit = await slot.findByRole("button", { name: "Save disabled draft" });
  fireEvent.change(slot.getByRole("combobox", { name: "Source" }), { target: { value: "bb.thread.created" } });
  fireEvent.change(slot.getByRole("textbox", { name: "Name" }), { target: { value: "watch" } });
  fireEvent.change(slot.getByRole("combobox", { name: "Action" }), { target: { value: "record" } });
  expect(submit).toHaveProperty("disabled", false);
  fireEvent.click(submit);
  expect(within(await slot.findByRole("alert")).getByText("Choose a BB project.")).toBeDefined();
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.create")).toBe(false);
  pick(slot.getByRole("combobox", { name: "Project" }), "Other");
  fireEvent.click(submit);
  await waitFor(() =>
    expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({
      options: { subPath: "all/proj_other/trg_demo/activity", replace: true },
    }),
  );
  expect(slot.inspection.rpcCalls).toContainEqual({
    method: "manage.create",
    input: { projectId: "proj_other", name: "watch", type: "bb.thread.created", config: {} },
  });
});

it("clears detail on project change even if a previous request resolves late", async () => {
  let complete: (value: Result<"manage.detail">) => void = () => {};
  const delayed = new Promise<Result<"manage.detail">>((resolve) => {
    complete = resolve;
  });
  const slot = projectPage(path, {
    "manage.list": ({ projectId }) => ({
      items: projectId === "proj_demo" ? [summary] : [],
      nextCursor: null,
      projectEmpty: projectId === "proj_other",
      paused: false,
    }),
    "manage.detail": () => delayed,
  });
  await slot.findByText("Loading trigger…");
  slot.lifecycle.rerender(<Panel subPath="proj_other" />);
  complete({ ...detail, trigger, subscriptions: [access] });
  await slot.findByText("Connect events to your work");
  expect(slot.queryByText(trigger.name)).toBeNull();
  expect(slot.queryByText(recipient)).toBeNull();
});

it("mounts Settings independently, confirms or cancels pause and routes from the header to native settings", async () => {
  let paused = false;
  const header = renderSlot({ component: Header }, { subPath: path + "/subscribers" }, { sdk });
  fireEvent.click(header.getByRole("button", { name: "Foundry settings" }));
  expect(header.inspection.navigateCalls).toEqual([{ method: "experimental_toSettings" }]);
  header.unmount();
  const slot = renderSlot<PluginSettingsSectionProps, typeof managementContract>(
    settings,
    {},
    {
      experimental_rpcContract: managementContract,
      rpc: {
        ...defaultRpc,

        "manage.status": () => ({ paused }),
        "manage.pause": (input) => {
          paused = input.paused;
          return { paused };
        },
      } satisfies Handlers,
    },
  );
  expect(slot.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
    "Workers",
    "Integrations",
    "Recording",
    "Data and access",
  ]);
  fireEvent.click(slot.getByRole("button", { name: "Manage integrations" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: "catalog/integrations" } });
  fireEvent.click(await slot.findByRole("button", { name: "Pause all projects" }));
  fireEvent.click(within(await slot.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.pause")).toBe(false);
  fireEvent.click(slot.getByRole("button", { name: "Pause all projects" }));
  fireEvent.click(within(await slot.findByRole("dialog")).getByRole("button", { name: "Pause all projects" }));
  await slot.findByRole("button", { name: "Resume all projects" });
  expect(paused).toBe(true);
  fireEvent.click(slot.getByRole("button", { name: "Manage subscribers in Foundry" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ method: "toPluginPanel", path: "manage" });
});

it("distinguishes query failure, filtered project results and a missing trigger", async () => {
  let listFails = true;
  const slot = projectPage(path, {
    "manage.list": () => {
      if (listFails) throw new Error("unavailable");
      return { ...empty, projectEmpty: false, paused: false };
    },
    "manage.detail": () => null,
  });
  await slot.findByText("This trigger is missing from the selected project.");
  expect(slot.inspection.rpcCalls.some((call) => call.method === "manage.list")).toBe(false);
  slot.lifecycle.rerender(<Panel subPath={projectId} />);
  const list = within(slot.getByRole("region", { name: "Trigger list" }));
  await list.findByText("Could not load triggers.");
  listFails = false;
  fireEvent.click(list.getByRole("button", { name: "Retry" }));
  await list.findByText("No triggers match these filters.");
  fireEvent.click(list.getByRole("button", { name: "View archived triggers" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "manage.list",
      input: { projectId, status: "archived", search: "", limit: 25 },
    }),
  );
});

it("searches once typing settles and keeps the list and pause banner in place while it loads", async () => {
  let finish: (page: Result<"manage.list">) => void = () => {};
  const page = { ...empty, items: [summary], paused: true, projectEmpty: false };
  const sent: string[] = [];
  const searches = () => sent;
  const slot = projectPage(projectId, {
    "manage.list": ({ search }) => {
      sent.push(search);
      return search
        ? new Promise<Result<"manage.list">>((resolve) => {
            finish = resolve;
          })
        : page;
    },
  });
  const row = await slot.findByRole("button", { name: /watch-codex/ });
  const field = slot.getByRole("searchbox", { name: "Search triggers" });
  for (const text of ["w", "wa", "wat"]) fireEvent.change(field, { target: { value: text } });
  await waitFor(() => expect(searches()).toEqual(["", "wat"]));
  expect(slot.getByRole("button", { name: /watch-codex/ })).toBe(row);
  expect(slot.getByText("Recording is paused across all projects.")).toBeDefined();
  expect(slot.queryByText("Loading triggers…")).toBeNull();
  finish({ ...page, items: [] });
  expect(await slot.findByText("No triggers match these filters.")).toBeDefined();
  expect(searches()).toEqual(["", "wat"]);
});

it("asks for a project before listing worker runs instead of taking the first one", async () => {
  const slot = projectPage("activity", {
    "feed.list": () => ({ ...empty, paused: false, pending: 0, attention: 0, projectPending: 0 }),
    "workers.list": () => ({ workers: [], runs: [], latest: [], bindings: [], pins: [], pending: [], linked: false }),
  });
  fireEvent.click(await slot.findByRole("button", { name: "Worker runs" }));
  expect(slot.getByText("Choose a project to see its worker runs.")).toBeDefined();
  expect(slot.getByRole("combobox", { name: "Filter by project" })).toHaveProperty("value", "");
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "workers.list")).toBe(false);
  pick(slot.getByRole("combobox", { name: "Filter by project" }), "Other");
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: "proj_other/activity" } });
});

it("routes the palette search, scoped feed and review inbox without substituting projects", async () => {
  const slot = projectPage("search", {
    "manage.list": () => ({ ...empty, items: [summary], paused: false, projectEmpty: false }),
    "feed.pending": () => ({ pending: 2 }),
    "feed.list": () => ({ ...empty, paused: false, pending: 0, attention: 0, projectPending: 2 }),
  });
  await waitFor(() => expect(document.activeElement).toBe(slot.getByRole("searchbox", { name: "Search triggers" })));
  expect(await slot.findByTitle("2 awaiting review")).toBeDefined();
  fireEvent.click(slot.getByRole("button", { name: "Activity feed" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: "activity" } });
  slot.lifecycle.rerender(<Panel subPath="activity/review" />);
  expect(await slot.findByRole("combobox", { name: "Outcome" })).toHaveProperty("value", "review");
  pick(slot.getByRole("combobox", { name: "Filter by project" }), "Other");
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: "proj_other/activity/review" } });
  slot.lifecycle.rerender(<Panel subPath="proj_other/activity/review/github.issue" />);
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "feed.list",
      input: { projectId: "proj_other", outcome: "review", type: "github.issue", limit: 25 },
    }),
  );
  expect(parseRoute("activity/unknown")).toBeNull();
  expect(parseRoute("activity/review/other")).toBeNull();
});

it("alerts only after an opted-in review count increases and opens the inbox", async () => {
  let pending = 1;
  const slot = projectPage("automations", {
    "feed.pending": () => ({ pending }),
    "manage.list": () => ({ ...empty, items: [summary], paused: false, projectEmpty: false }),
  });
  await slot.findByTitle("1 awaiting review");
  fireEvent.click(slot.getByRole("button", { name: "Show new review alerts while Foundry is open" }));
  expect(slot.queryByRole("button", { name: "Review" })).toBeNull();
  pending = 2;
  await queries.invalidateQueries({ queryKey: ["project", null, "pending"] });
  fireEvent.click(await slot.findByRole("button", { name: "Review" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: "activity/review" } });
});

it("refreshes the badge and filtered count together without an extra count RPC", async () => {
  let count = 3;
  const slot = projectPage("activity/review/github.issue", {
    "feed.list": () => ({ ...empty, paused: false, pending: count - 1, attention: 0, projectPending: count }),
  });
  await slot.findByTitle("3 awaiting review");
  await slot.findByRole("button", { name: "Awaiting review 2", pressed: true });
  count = 1;
  fireEvent.click(slot.getByRole("button", { name: "Refresh" }));
  await slot.findByTitle("1 awaiting review");
  await slot.findByText("Nothing awaits your review.");
  expect(slot.inspection.rpcCalls.map((call) => call.method)).toEqual(["feed.list", "feed.list"]);
});

it("restores the filtered list, folded groups, scroll and focus after using all detail tabs", async () => {
  const slot = projectPage("automations", {
    "manage.list": () => ({
      ...empty,
      items: [summary, { ...summary, id: "trg_other", projectId: "proj_other" }],
      paused: false,
      projectEmpty: false,
    }),
    "manage.detail": () => ({ ...detail, trigger, subscriptions: [] }),
    "manage.activity": () => empty,
    "manage.events": () => empty,
  });
  await slot.findByRole("button", { name: "Other" });
  fireEvent.change(slot.getByRole("searchbox"), { target: { value: "watch" } });
  fireEvent.change(slot.getByRole("combobox", { name: "Trigger status" }), { target: { value: "enabled" } });
  fireEvent.change(slot.getByRole("combobox", { name: "Source" }), { target: { value: "bb.thread.created" } });
  fireEvent.click(await slot.findByRole("button", { name: "Other" }));
  // The search runs once typing has settled.
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "manage.list",
      input: { projectId: null, search: "watch", status: "enabled", type: "bb.thread.created", limit: 25 },
    }),
  );
  await waitFor(() => expect(queries.isFetching()).toBe(0));
  const row = slot.getByRole("button", { name: /watch-codex/ });
  const scroll = row.closest(".trg-list-scroll");
  if (!scroll) throw new Error("List must scroll independently");
  scroll.scrollTop = 90;
  fireEvent.click(row);
  slot.lifecycle.rerender(<Panel subPath={"all/" + path + "/activity"} />);
  expect(document.activeElement).toBe(slot.getByRole("button", { name: "Back to Automations" }));
  for (const [name, view] of [
    ["Test", "test"],
    ["Subscribers (0)", "subscribers"],
    ["Activity", "activity"],
  ] as const) {
    const nav = within(await slot.findByRole("navigation", { name: "Trigger detail views" }));
    expect(nav.getAllByRole("button")).toHaveLength(3);
    fireEvent.click(nav.getByRole("button", { name }));
    const subPath = "all/" + path + "/" + view;
    expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath } });
    slot.lifecycle.rerender(<Panel subPath={subPath} />);
    expect(nav.getByRole("button", { name }).getAttribute("aria-current")).toBe("page");
  }
  fireEvent.click(slot.getByRole("button", { name: "Back to Automations" }));
  slot.lifecycle.rerender(<Panel subPath="automations" />);
  expect(slot.getByRole("searchbox")).toHaveProperty("value", "watch");
  expect(slot.getByLabelText("Source")).toHaveProperty("value", "bb.thread.created");
  expect(slot.getByLabelText("Trigger status")).toHaveProperty("value", "enabled");
  expect(slot.getByRole("button", { name: "Other" }).getAttribute("aria-expanded")).toBe("false");
  const restored = slot.getByRole("button", { name: /watch-codex/ });
  expect(document.activeElement).toBe(restored);
  expect(restored.closest(".trg-list-scroll")?.scrollTop).toBe(90);
});
