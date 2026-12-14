// @vitest-environment happy-dom
import { fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { findEntry } from "../src/core/catalog";
import { internalName } from "../src/core/model";
import { hookFixtures } from "./webhook-fixture";
import { parseRoute } from "../src/ui/data/routes";
import { Panel, projectId, trigger, disconnected, empty, path, pick, projectPage, resetPanel } from "./panel-fixture";

import { preset } from "./fixtures";

afterEach(resetPanel);
it("browses the local catalog, configures a signed Sentry trigger and restores the search", async () => {
  const slot = projectPage("catalog", {});
  expect(slot.getByRole("button", { name: "Templates", pressed: true })).toBeDefined();
  const search = slot.getByRole("searchbox", { name: "Search templates" });
  fireEvent.change(search, { target: { value: "Sentry" } });
  fireEvent.click(slot.getByRole("button", { name: /Use template.*Investigate new Sentry issues/i }));
  const preview = "catalog/sentry-created/1";
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: preview } });
  slot.lifecycle.rerender(<Panel subPath={preview} />);
  expect(await slot.findByText("Choose a BB project to see its connected Sentry projects.")).toBeDefined();
  expect(slot.getByRole("button", { name: "Connect a Sentry project" })).toHaveProperty("disabled", true);
  expect(slot.queryByLabelText("Sentry project ID")).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  expect(await slot.findByText("Choose a connected Sentry project under When, or connect one.")).toBeDefined();
  fireEvent.click(slot.getByRole("button", { name: "Back to Catalog" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: "catalog" } });
  slot.lifecycle.rerender(<Panel subPath="catalog" />);
  expect(slot.getByRole("searchbox")).toHaveProperty("value", "Sentry");
  expect(new Set(slot.inspection.rpcCalls.map(({ method }) => method))).toEqual(
    new Set(["feed.pending", "tasks.presets"]),
  );
});

it("reviews a pinned template from first use before creating a customized disabled draft", async () => {
  const slot = projectPage(projectId, {
    "manage.list": () => ({ ...empty, paused: false, projectEmpty: true }),
    "manage.create": ({ name, config }) => ({ ...trigger, name, config, enabled: false }),
  });
  fireEvent.click(await slot.findByRole("button", { name: "Browse catalog" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: projectId + "/catalog" } });
  slot.lifecycle.rerender(<Panel subPath={projectId + "/catalog"} />);
  fireEvent.click(slot.getByRole("button", { name: /Use template.*Review new threads/ }));
  const review = projectId + "/catalog/new-thread/1";
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: review } });
  slot.lifecycle.rerender(<Panel subPath={review} />);
  const name = await slot.findByRole("textbox", { name: "Name" });
  expect(name).toHaveProperty("value", "Review new threads");
  pick(slot.getByRole("combobox", { name: "Provider" }), "codex");
  expect(slot.getByRole("combobox", { name: "Project" })).toHaveProperty("value", "Demo");
  fireEvent.change(slot.getByRole("combobox", { name: "Action" }), { target: { value: "record" } });

  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.create")).toBe(false);
  fireEvent.change(name, { target: { value: "custom" } });
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  await waitFor(() =>
    expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: path + "/activity" } }),
  );
  expect(slot.inspection.rpcCalls.find((call) => call.method === "manage.create")).toEqual({
    method: "manage.create",
    input: {
      projectId,
      name: "custom",
      type: "bb.thread.created",
      config: { providerId: "codex", scope: "root" },
      template: { id: "new-thread", version: 1 },
    },
  });
});

it("requires fresh review instead of substituting another template version", () => {
  const slot = projectPage("catalog/new-codex/2", {});
  expect(slot.getByText(/version is unavailable/)).toBeDefined();
  expect(slot.queryByRole("button", { name: "Save disabled draft" })).toBeNull();
  expect(slot.inspection.rpcCalls.every((call) => ["feed.pending", "webhooks.list"].includes(call.method))).toBe(true);
  expect(parseRoute("catalog/new-codex/0")).toBeNull();
  expect(parseRoute("catalog/new-codex/1/extra")).toBeNull();
});

it.each([
  {
    id: "bug-fix-pr",
    label: "Repository",
    ids: "42",
    type: "github.issue",
    config: { action: "triaged", repositoryId: "42" },
  },
  {
    id: "sentry-created",
    label: "Sentry project",
    ids: "Project 42, installation b2ad44c3-f121-4e32-aad0-9691d1526b4f",
    type: "sentry.issue",
    config: {
      action: "created",
      installationId: "b2ad44c3-f121-4e32-aad0-9691d1526b4f",
      sentryProjectId: "42",
    },
  },
] as const)(
  "binds $id to the project's only connected resource and saves no secrets",
  async ({ id, label, ids, type, config }) => {
    const slot = projectPage(projectId + "/catalog/" + id + "/1", {
      "tasks.projects": () => [{ id: "tracker", name: "Demo tasks", prefix: "DEMO" }],
      "manage.create": ({ name }) => ({ ...trigger, name, enabled: false }),
    });
    const submit = await slot.findByRole("button", { name: "Save disabled draft" });
    // The sole connected resource is chosen for a fresh draft, with its webhook named beside it.
    await waitFor(() => expect(slot.getByRole("combobox", { name: label })).toHaveProperty("value", ids));
    expect(slot.getByText(type === "github.issue" ? "github (enabled)" : "sentry (enabled)")).toBeDefined();
    expect(slot.queryByLabelText(/ ID$/)).toBeNull();
    expect(slot.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(slot.getByRole("combobox", { name: "Linked tracker" })).toHaveProperty("value", "tracker"),
    );
    fireEvent.change(slot.getByRole("combobox", { name: "Assignment" }), { target: { value: "none" } });
    fireEvent.click(submit);
    const displayName = findEntry({ id, version: 1 })?.title ?? "";
    await waitFor(() =>
      expect(slot.inspection.rpcCalls.find(({ method }) => method === "manage.create")).toMatchObject({
        input: {
          name: internalName(displayName),
          displayName,
          template: { id, version: 1 },
          type,
          config,
          projectId,
          webhookId: "00000000-0000-4000-8000-00000000000" + (type === "github.issue" ? 0 : 1),
          plan: { mode: "automatic", trackerId: "tracker", reference: null },
        },
      }),
    );
    const create = slot.inspection.rpcCalls.find(({ method }) => method === "manage.create");
    expect(JSON.stringify(create)).not.toMatch(/secret/i);
  },
);

it("previews and saves an agent task template without linking an existing task", async () => {
  const slot = projectPage(projectId + "/catalog/weekly-maintenance/1", {
    "tasks.projects": () => [{ id: "tracker", name: "Demo tasks", prefix: "DEMO" }],
    "tasks.presets": () => [preset],
    "manage.nextRuns": () =>
      Array.from({ length: 5 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + 7 * i, 9)).toISOString()),
    "manage.create": ({ name, projectId }) => ({ ...trigger, name, projectId, enabled: false }),
  });
  await slot.findByText("Show next five runs");
  expect(slot.getByRole("combobox", { name: "Assignment" })).toHaveProperty("value", "agent");
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  expect(slot.getByText(/Choose an agent preset/)).toBeDefined();
  await slot.findByRole("option", { name: preset.name });
  fireEvent.change(slot.getByRole("combobox", { name: "Agent preset" }), { target: { value: preset.id } });
  expect(slot.getByRole("textbox", { name: "Task title" }).textContent).toContain("Event date");
  fireEvent.click(slot.getByText("Preview generated task"));
  expect(slot.getByText(/^Dependency updates for Jan /)).toBeDefined();
  expect(slot.inspection.rpcCalls.some((call) => call.method === "manage.create")).toBe(false);
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls.find((call) => call.method === "manage.create")).toMatchObject({
      input: {
        projectId,
        name: "weekly-dependency-updates",
        displayName: "Weekly dependency updates",
        template: { id: "weekly-maintenance", version: 1 },
        plan: {
          title: "Dependency updates for {{formatted.date}}",
          agent: { id: preset.id, fingerprint: preset.fingerprint },
          trackerId: "tracker",
          mode: "automatic",
          status: "todo",
          reference: null,
        },
      },
    }),
  );
});

it("requires a fresh five-run preview after changing the weekly maintenance schedule", async () => {
  // A task template starts in the device zone; pin it so the change below is always a change.
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...new Intl.DateTimeFormat("en", { timeZone: "UTC" }).resolvedOptions(),
    timeZone: "UTC",
  });
  const slot = projectPage(projectId + "/catalog/weekly-maintenance/1", {
    "tasks.presets": () => [preset],
    "manage.nextRuns": () =>
      Array.from({ length: 5 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + 7 * i, 9)).toISOString()),
  });
  const submit = await slot.findByRole("button", { name: "Save disabled draft" });
  expect(submit).toHaveProperty("disabled", true);
  await slot.findByText("Show next five runs");
  expect(submit).toHaveProperty("disabled", false);
  const reveal = slot.queryByRole("button", { name: "Change time zone" });
  if (reveal) fireEvent.click(reveal);
  pick(slot.getByRole("combobox", { name: "Time zone" }), "America/New_York");
  expect(submit).toHaveProperty("disabled", true);
  expect(slot.queryByText("Next five runs")).toBeNull();
  expect(slot.inspection.rpcCalls.filter((call) => call.method === "manage.nextRuns")).toEqual([
    { method: "manage.nextRuns", input: { cron: "0 9 * * 1", timeZone: "UTC" } },
  ]);
});

it.each(["new-codex", "bug-fix-pr"])("resets the %s template on a project route change", async (id) => {
  const suffix = "/catalog/" + id + "/1";
  const slot = projectPage(projectId + suffix, {
    "webhooks.list": () =>
      hookFixtures({ github: disconnected, sentry: disconnected })
        .map((h) => ({
          ...h,
          settings: {
            ...h.settings,
            scopes: [
              ...h.settings.scopes,
              { type: "github.issue" as const, projectId: "proj_other", config: { repositoryId: "456" } },
            ],
          },
        }))
        .filter((h) => h.settings.provider === "github"),
    "tasks.projects": () => [{ id: "tracker", name: "Demo tasks", prefix: "DEMO" }],
    "manage.create": ({ name, projectId }) => ({ ...trigger, name, projectId, enabled: false }),
  });
  fireEvent.change(await slot.findByRole("textbox", { name: "Name" }), { target: { value: "first-project" } });
  const repo = () => slot.getByRole("combobox", { name: "Repository" });
  if (id === "bug-fix-pr") await waitFor(() => expect(repo()).toHaveProperty("value", "42"));
  slot.lifecycle.rerender(<Panel subPath={"proj_other" + suffix} />);
  const warning = within(await slot.findByRole("dialog", { name: "Discard unsaved changes?" }));
  fireEvent.click(warning.getByRole("button", { name: "Discard changes" }));
  expect(slot.getByRole("combobox", { name: "Project" })).toHaveProperty("value", "Other");
  const title = findEntry({ id, version: 1 })?.title ?? "";
  expect(slot.getByRole("textbox", { name: "Name" })).toHaveProperty("value", title);
  if (id === "bug-fix-pr") {
    fireEvent.change(slot.getByRole("combobox", { name: "Assignment" }), { target: { value: "none" } });
    await waitFor(() => expect(repo()).toHaveProperty("value", "456"));
    await waitFor(() =>
      expect(slot.getByRole("combobox", { name: "Linked tracker" })).toHaveProperty("value", "tracker"),
    );
  }
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls.find(({ method }) => method === "manage.create")).toMatchObject({
      input: { name: internalName(title), projectId: "proj_other" },
    }),
  );
});

it("states a template's non-webhook prerequisite in its draft", async () => {
  const slot = projectPage(projectId + "/catalog/task-created/1", {});
  expect(await slot.findByText("Records nothing until the Tasks plugin sends task changes.")).toBeDefined();
});
