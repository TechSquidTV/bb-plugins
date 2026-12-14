// @vitest-environment happy-dom
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { queries, type Result } from "../src/ui/data/queries";
import {
  Panel,
  projectId,
  trigger,
  summary,
  sdk,
  empty,
  pick,
  projectPage,
  deployHooks,
  resetPanel,
} from "./panel-fixture";

afterEach(resetPanel);

it("validates draft creation inline and saves an exact provider as a disabled draft", async () => {
  const slot = projectPage(projectId + "/new", {
    "manage.list": () => ({ ...empty, projectEmpty: true, paused: false }),
    "manage.create": ({ name, config }) => ({ ...trigger, name, enabled: false, config }),
  });
  const save = await slot.findByRole("button", { name: "Save disabled draft" });
  fireEvent.click(save);
  expect(await slot.findByText("Choose an event under When.")).toBeDefined();
  fireEvent.change(slot.getByRole("combobox", { name: "Source" }), { target: { value: "bb.thread.created" } });
  const title = slot.getByRole("textbox", { name: "Name" });
  expect(title).toHaveProperty("value", "Thread created");
  fireEvent.change(title, { target: { value: "" } });
  fireEvent.click(save);
  expect(slot.getByText(/Enter a trigger name/)).toBeDefined();
  fireEvent.change(slot.getByRole("textbox", { name: "Name" }), { target: { value: "watch-codex" } });
  pick(slot.getByRole("combobox", { name: "Provider" }), "codex");
  fireEvent.change(slot.getByRole("combobox", { name: "Action" }), { target: { value: "record" } });
  fireEvent.click(save);
  await slot.findByText(/Saved watch-codex as a disabled draft/);
  expect(slot.inspection.rpcCalls).toContainEqual({
    method: "manage.create",
    input: { projectId, name: "watch-codex", type: "bb.thread.created", config: { providerId: "codex" } },
  });
});

it("keeps the new project open when an earlier draft finishes saving", async () => {
  const suffix = "/catalog/new-codex/1";
  let finish: (value: Result<"manage.create">) => void = () => {};
  const pending = new Promise<Result<"manage.create">>((resolve) => {
    finish = resolve;
  });
  const slot = projectPage(projectId + suffix, { "manage.create": () => pending });
  fireEvent.click(await slot.findByRole("button", { name: "Save disabled draft" }));
  await waitFor(() => expect(queries.isMutating()).toBe(1));
  slot.lifecycle.rerender(<Panel subPath={"proj_other" + suffix} />);
  finish({ ...trigger, enabled: false });
  await waitFor(() => expect(queries.isMutating()).toBe(0));
  expect(slot.inspection.navigateCalls).toEqual([]);
  expect(slot.getByRole("combobox", { name: "Project" })).toHaveProperty("value", "Other");
});

it("keeps the authored task and rebinds the tracker when the form changes projects", async () => {
  const slot = projectPage(projectId + "/new", {
    "tasks.projects": ({ projectId: id }) => [
      { id: id === projectId ? "tracker" : "other-tracker", name: "Demo tasks", prefix: "DEMO" },
    ],
    "manage.create": ({ name, projectId }) => ({ ...trigger, name, projectId, enabled: false }),
  });
  const change = (name: string, value: string) =>
    fireEvent.change(slot.getByRole("combobox", { name }), { target: { value } });
  fireEvent.change(await slot.findByRole("textbox", { name: "Name" }), { target: { value: "review-failure" } });
  change("Source", "bb.thread.failed");
  await slot.findByRole("option", { name: "Demo tasks (DEMO)" });
  const title = slot.getByRole("textbox", { name: "Task title" });
  title.textContent = "Investigate this failure";
  fireEvent.input(title);
  await slot.behavior.setComposerText("Reproduce locally first.");
  pick(slot.getByRole("combobox", { name: "Project" }), "Other");
  expect(slot.getByText("Create a task")).toBeDefined();
  await waitFor(() =>
    expect(slot.getByRole("combobox", { name: "Linked tracker" })).toHaveProperty("value", "other-tracker"),
  );
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls.find(({ method }) => method === "manage.create")).toMatchObject({
      input: {
        projectId: "proj_other",
        type: "bb.thread.failed",
        plan: {
          trackerId: "other-tracker",
          title: "Investigate this failure",
          instructions: "Reproduce locally first.",
          mode: "automatic",
          status: "backlog",
          reference: null,
        },
      },
    }),
  );
});

it("restores only the form handed off to integration management in this project", async () => {
  const route = projectId + "/catalog/issue-triage/1";
  const handlers = {};
  const slot = projectPage(route, handlers);
  fireEvent.click(await slot.findByRole("button", { name: "Manage integration" }));
  cleanup();
  const untouched = projectPage(route, handlers);
  fireEvent.change(await untouched.findByRole("textbox", { name: "Name" }), { target: { value: "Kept" } });
  fireEvent.click(await untouched.findByRole("button", { name: "Manage integration" }));
  cleanup();
  const back = projectPage(route, handlers);
  expect(await back.findByRole("textbox", { name: "Name" })).toHaveProperty("value", "Kept");
  await waitFor(() => expect(back.getByRole("combobox", { name: "Repository" })).toHaveProperty("value", "42"));
  cleanup();
  const fresh = projectPage(route, handlers);
  expect(await fresh.findByRole("textbox", { name: "Name" })).toHaveProperty("value", "Triage new issues");
});

it("keeps a draft mounted when the project list fails to refresh", async () => {
  const slot = projectPage(projectId + "/new", {
    "manage.list": () => ({ ...empty, items: [summary], paused: false, projectEmpty: false }),
  });
  const name = await slot.findByRole("textbox", { name: "Name" });
  fireEvent.change(name, { target: { value: "Keep me" } });
  const list = vi.spyOn(sdk.projects, "list").mockRejectedValueOnce(new Error("offline"));
  try {
    await queries.invalidateQueries({ queryKey: ["projects"] });
    expect(await slot.findByText(/Could not refresh BB projects/)).toBeDefined();
    expect(slot.getByRole("textbox", { name: "Name" })).toHaveProperty("value", "Keep me");
    fireEvent.click(slot.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(slot.queryByText(/Could not refresh BB projects/)).toBeNull());
    expect(slot.getByRole("textbox", { name: "Name" })).toBe(name);
  } finally {
    list.mockRestore();
  }
});

it("protects typed drafts on tab, Cancel and host Back, and only discards after confirmation", async () => {
  const route = projectId + "/new";
  const slot = projectPage(route, {
    "manage.list": () => ({ ...empty, items: [summary], paused: false, projectEmpty: false }),
  });
  const name = await slot.findByRole("textbox", { name: "Name" });
  fireEvent.change(name, { target: { value: "Keep me" } });
  for (const target of ["Activity feed", "Catalog", "Cancel", "Back to Automations"]) {
    fireEvent.click(slot.getByRole("button", { name: target }));
    const dialog = within(slot.getByRole("dialog", { name: "Discard unsaved changes?" }));
    expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Keep editing" }));
    fireEvent.click(dialog.getByRole("button", { name: "Keep editing" }));
    expect(slot.inspection.navigateCalls).toEqual([]);
    expect(name).toHaveProperty("value", "Keep me");
  }
  slot.lifecycle.rerender(<Panel subPath={projectId} />);
  fireEvent.click(slot.getByRole("button", { name: "Keep editing" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: route } });
  expect(slot.inspection.navigateCalls.at(-1)).not.toHaveProperty("options.replace", true);
  slot.lifecycle.rerender(<Panel subPath={route} />);
  expect(slot.getByRole("textbox", { name: "Name" })).toHaveProperty("value", "Keep me");
  fireEvent.click(slot.getByRole("button", { name: "Activity feed" }));
  fireEvent.click(slot.getByRole("button", { name: "Discard changes" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: projectId + "/activity" } });
  expect(slot.inspection.rpcCalls.some((call) => call.method === "manage.create")).toBe(false);
});

it("does not warn after selecting a sole tracker automatically or undoing the only edit", async () => {
  const slot = projectPage(projectId + "/catalog/issue-triage/1", {
    "tasks.projects": () => [{ id: "tracker", name: "Demo tasks", prefix: "DEMO" }],
  });
  await waitFor(() =>
    expect(slot.getByRole("combobox", { name: "Linked tracker" })).toHaveProperty("value", "tracker"),
  );
  const name = slot.getByRole("textbox", { name: "Name" });
  const original = name.getAttribute("value");
  fireEvent.change(name, { target: { value: "Quick change" } });
  fireEvent.change(name, { target: { value: original } });
  fireEvent.click(slot.getByRole("button", { name: "Back to Catalog" }));
  expect(slot.queryByRole("dialog")).toBeNull();
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: projectId + "/catalog" } });
});

it("focuses the first invalid field and clears each task error as it is fixed", async () => {
  const slot = projectPage(projectId + "/new", {
    "manage.list": () => ({ ...empty, paused: false, projectEmpty: false }),
    "tasks.projects": () => [
      { id: "a", name: "A", prefix: "AA" },
      { id: "b", name: "B", prefix: "BB" },
    ],
  });
  fireEvent.change(await slot.findByRole("combobox", { name: "Source" }), { target: { value: "bb.thread.created" } });
  await slot.findByRole("option", { name: "A (AA)" });
  const title = slot.getByRole("textbox", { name: "Task title" });
  title.textContent = "";
  fireEvent.input(title);
  const description = slot.getByRole("group", { name: "Task description" });
  await slot.behavior.setComposerText("{{missing.path}}");
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  expect(document.activeElement).toBe(title);
  for (const field of [title, description, slot.getByRole("combobox", { name: "Linked tracker" })]) {
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.getAttribute("role")).toBe("alert");
  }
  title.textContent = "Fixed";
  fireEvent.input(title);
  expect(slot.queryByText("Enter a task title.")).toBeNull();
  expect(slot.getByText(/unsupported variable in the task description/)).toBeDefined();
  expect(slot.inspection.rpcCalls.some((call) => call.method === "manage.create")).toBe(false);
});

it("blocks stale filters and variables when switching to a custom webhook with fewer mapped fields", async () => {
  const slot = projectPage(projectId + "/new", {
    "manage.list": () => ({ ...empty, projectEmpty: true, paused: false }),
    "webhooks.list": deployHooks,
  });
  const save = await slot.findByRole("button", { name: "Save disabled draft" });
  await slot.findByRole("option", { name: "Custom webhook" });
  fireEvent.change(slot.getByRole("combobox", { name: "Source" }), { target: { value: "custom.webhook" } });
  // Two webhooks allow the same event, so nothing is chosen for the user and each is listed by origin.
  const event = await slot.findByRole("combobox", { name: "Event" });
  expect(event).toHaveProperty("value", "");
  const choose = (index: number) => pick(event, "Deploy " + index);
  choose(0);
  expect(event).toHaveProperty("value", "deploy");
  expect(slot.getByText("Deploy 0 (enabled)")).toBeDefined();
  const title = slot.getByRole("textbox", { name: "Task title" });
  title.textContent = "{{status}}";
  fireEvent.input(title);
  expect(title.querySelector("[data-variable='status']")).toBeTruthy();
  expect(slot.queryByLabelText("Event name")).toBeNull();
  fireEvent.change(slot.getByLabelText("Status"), { target: { value: "failed" } });
  expect(save).toHaveProperty("disabled", false);
  choose(1);
  expect(slot.getByText(/Clear filters for unmapped fields/)).toBeDefined();
  fireEvent.click(save);
  expect(await slot.findByText(/Clear the filters this webhook does not map/)).toBeDefined();
  expect(slot.getByText(/unsupported variable in the task title/)).toBeDefined();
  expect(title.querySelector("[data-variable='status']")?.getAttribute("title")).toBe("Unavailable variable status");
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.create")).toBe(false);
  fireEvent.change(slot.getByLabelText("Status"), { target: { value: "" } });
  expect(slot.queryByLabelText("Status")).toBeNull();
  expect(save).toHaveProperty("disabled", false);
});
