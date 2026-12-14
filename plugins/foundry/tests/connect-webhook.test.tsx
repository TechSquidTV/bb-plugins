// @vitest-environment happy-dom
import { fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vite-plus/test";
import { errors } from "../src/core/errors";
import type { Hook } from "../src/core/webhooks";
import { projectId, trigger, detail, disconnected, empty, path, pick, projectPage, resetPanel } from "./panel-fixture";
import { hook } from "./webhook-fixture";

afterEach(resetPanel);

it("connects a repository in a dialog outside the draft, then binds the draft to it", async () => {
  const hooks: Hook[] = [];
  const slot = projectPage(projectId + "/catalog/issue-triage/1", {
    "tasks.projects": () => [{ id: "tracker", name: "Demo tasks", prefix: "DEMO" }],
    "webhooks.list": () => hooks,
    "webhooks.save": ({ settings }) => {
      const id = "00000000-0000-4000-8000-000000000009";
      hooks.push(hook(settings, { id, enabled: false }));
      return { id, generation: 1 };
    },
    "webhooks.enable": ({ id, enabled }) => {
      hooks.splice(0, 1, { ...hooks[0]!, enabled, generation: 2 });
      return { id, generation: 2 };
    },
    "manage.create": ({ name }) => ({ ...trigger, name, enabled: false }),
  });
  expect(await slot.findByText("No repositories are connected to this project yet.")).toBeDefined();
  expect(slot.queryByRole("combobox", { name: "Repository" })).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Connect a repository" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a repository" }));
  expect(dialog.getByText(/stays if you cancel the draft/)).toBeDefined();
  // Exactly one resource of this project and event type: no project, event family or second scope.
  expect(dialog.queryByRole("combobox", { name: "Project" })).toBeNull();
  expect(dialog.queryByLabelText("GitHub events")).toBeNull();
  expect(dialog.queryByRole("button", { name: /Allow another/ })).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "Save webhook" }));
  expect(await dialog.findByText(/Check the name, credential/)).toBeDefined();
  expect((await dialog.findByLabelText("Repository ID")).getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(dialog.getByLabelText("Webhook name"), { target: { value: "Team issues" } });
  fireEvent.change(dialog.getByLabelText("Repository ID"), { target: { value: "123" } });
  fireEvent.change(dialog.getByLabelText("GitHub signing secret"), { target: { value: "PRIVATE_SIGNING_KEY" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save webhook" }));
  // The draft is bound at once, and the dialog stays for the setup the sender still needs.
  const finish = within(await slot.findByRole("dialog", { name: "Finish in GitHub" }));
  expect(await finish.findByText(/Reception disabled/)).toBeDefined();
  expect(finish.getByText(/credential cannot be shown again/)).toBeDefined();
  expect(finish.getByText(/\/hooks\/00000000-0000-4000-8000-000000000009/)).toBeDefined();
  expect(finish.getByRole("button", { name: "Finish later" })).toBeDefined();
  expect(slot.inspection.rpcCalls.find(({ method }) => method === "webhooks.save")).toEqual({
    method: "webhooks.save",
    input: {
      settings: {
        label: "Team issues",
        provider: "github",
        scopes: [{ projectId, type: "github.issue", config: { repositoryId: "123" } }],
      },
      secret: "PRIVATE_SIGNING_KEY",
    },
  });
  await waitFor(() => expect(slot.getByRole("combobox", { name: "Repository" })).toHaveProperty("value", "123"));
  expect(slot.getByText("Team issues (disabled)")).toBeDefined();
  expect(slot.getByText(/enable the webhook in Catalog → Integrations before enabling the trigger/)).toBeDefined();
  fireEvent.click(finish.getByRole("button", { name: "Enable reception" }));
  expect(await finish.findByText("Reception enabled")).toBeDefined();
  expect(slot.inspection.rpcCalls.find(({ method }) => method === "webhooks.enable")).toEqual({
    method: "webhooks.enable",
    input: { id: "00000000-0000-4000-8000-000000000009", generation: 1, enabled: true },
  });
  fireEvent.click(finish.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
  expect(slot.queryByText(/enable the webhook in Catalog → Integrations before enabling the trigger/)).toBeNull();
  expect(slot.getByRole("button", { name: "Connect another repository" })).toBeDefined();
  fireEvent.change(slot.getByRole("combobox", { name: "Assignment" }), { target: { value: "none" } });
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls.find(({ method }) => method === "manage.create")).toMatchObject({
      input: {
        projectId,
        type: "github.issue",
        config: { action: "opened", repositoryId: "123" },
        webhookId: "00000000-0000-4000-8000-000000000009",
      },
    }),
  );
});

it("adds one repository to an existing webhook only after an explicit confirmation", async () => {
  const id = "00000000-0000-4000-8000-000000000009";
  const base = hook(
    {
      label: "Org hook",
      provider: "github",
      scopes: [{ projectId: "proj_other", type: "github.issue", config: { repositoryId: "1" } }],
    },
    { id, generation: 3 },
  );
  const hooks: Hook[] = [base];
  let conflict = true;
  const slot = projectPage(projectId + "/catalog/issue-triage/1", {
    "webhooks.list": () => hooks,
    "webhooks.save": ({ settings }) => {
      if (conflict) {
        conflict = false;
        hooks.splice(0, 1, { ...base, generation: 4 });
        throw new Error("conflict");
      }
      hooks.splice(0, 1, { ...base, generation: 5, settings });
      return { id, generation: 5 };
    },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect a repository" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a repository" }));
  fireEvent.click(await dialog.findByRole("button", { name: "Existing webhook" }));
  expect(dialog.queryByLabelText("GitHub signing secret")).toBeNull();
  fireEvent.change(dialog.getByLabelText("Repository ID"), { target: { value: "123" } });
  expect(dialog.getByText("Org hook (enabled)", { selector: "dd" })).toBeDefined();
  expect(
    dialog.getByText(/accepts this repository as soon as you add access, whether or not you save the trigger/),
  ).toBeDefined();
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "webhooks.save")).toBe(false);
  fireEvent.click(dialog.getByRole("button", { name: "Add access" }));
  // A changed webhook is shown again for a new decision, never retried silently.
  expect(await dialog.findByText(/Access was not added/)).toBeDefined();
  expect(slot.inspection.rpcCalls.filter(({ method }) => method === "webhooks.save")).toHaveLength(1);
  await waitFor(() =>
    expect(slot.inspection.rpcCalls.filter(({ method }) => method === "webhooks.list").length).toBeGreaterThan(1),
  );
  fireEvent.click(dialog.getByRole("button", { name: "Add access" }));
  const finish = within(await slot.findByRole("dialog", { name: "Finish in GitHub" }));
  expect(await finish.findByText(/keeps its credential and address/)).toBeDefined();
  expect(finish.queryByText(/cannot be shown again/)).toBeNull();
  expect(slot.inspection.rpcCalls.filter(({ method }) => method === "webhooks.save")[1]).toEqual({
    method: "webhooks.save",
    input: {
      target: { id, generation: 4 },
      settings: {
        label: "Org hook",
        provider: "github",
        scopes: [
          { projectId: "proj_other", type: "github.issue", config: { repositoryId: "1" } },
          { projectId, type: "github.issue", config: { repositoryId: "123" } },
        ],
      },
    },
  });
  await waitFor(() => expect(slot.getByRole("combobox", { name: "Repository" })).toHaveProperty("value", "123"));
});

it("sends a webhook that is rotating its key to the integration instead of adding access", async () => {
  const id = "00000000-0000-4000-8000-000000000009";
  const slot = projectPage(projectId + "/catalog/issue-triage/1", {
    "webhooks.list": () => [
      {
        id,
        generation: 3,
        enabled: true,
        path: "/hooks/" + id,
        refused: 0,
        triggers: [],
        recent: [],
        health: disconnected,
        overlapUntil: new Date(Date.now() + 60_000).toISOString(),
        settings: {
          label: "Org hook",
          provider: "github" as const,
          scopes: [{ projectId: "proj_other", type: "github.issue" as const, config: { repositoryId: "1" } }],
        },
      },
    ],
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect a repository" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a repository" }));
  fireEvent.click(await dialog.findByRole("button", { name: "Existing webhook" }));
  fireEvent.change(dialog.getByLabelText("Repository ID"), { target: { value: "123" } });
  expect(dialog.getByText(/Adding access would end\s+that early/)).toBeDefined();
  expect(dialog.getByRole("button", { name: "Add access" })).toHaveProperty("disabled", true);
});

it("adds access to a webhook whose key rotation has already ended", async () => {
  const id = "00000000-0000-4000-8000-000000000009";
  const slot = projectPage(projectId + "/catalog/issue-triage/1", {
    "webhooks.list": () => [
      {
        id,
        generation: 3,
        enabled: true,
        path: "/hooks/" + id,
        refused: 0,
        triggers: [],
        recent: [],
        health: disconnected,
        overlapUntil: new Date(Date.now() - 60_000).toISOString(),
        settings: {
          label: "Org hook",
          provider: "github" as const,
          scopes: [{ projectId: "proj_other", type: "github.issue" as const, config: { repositoryId: "1" } }],
        },
      },
    ],
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect a repository" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a repository" }));
  fireEvent.click(await dialog.findByRole("button", { name: "Existing webhook" }));
  fireEvent.change(dialog.getByLabelText("Repository ID"), { target: { value: "123" } });
  expect(dialog.queryByText(/Adding access would end/)).toBeNull();
  expect(dialog.getByRole("button", { name: "Add access" })).toHaveProperty("disabled", false);
});

it("asks once before saving a generated secret that was never copied", async () => {
  let saves = 0;
  const slot = projectPage(projectId + "/catalog/issue-triage/1", {
    "webhooks.list": () => [],
    "webhooks.save": () => {
      saves += 1;
      return { id: "00000000-0000-4000-8000-000000000009", generation: 1 };
    },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect a repository" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a repository" }));
  fireEvent.change(dialog.getByLabelText("Webhook name"), { target: { value: "Team issues" } });
  fireEvent.change(dialog.getByLabelText("Repository ID"), { target: { value: "123" } });
  fireEvent.click(dialog.getByRole("button", { name: "Generate secret" }));
  fireEvent.click(dialog.getByRole("button", { name: "Save webhook" }));
  expect(await dialog.findByText(/has not been copied and cannot be shown after saving/)).toBeDefined();
  expect(saves).toBe(0);
  expect(dialog.getByLabelText("GitHub signing secret")).toHaveProperty("value", expect.stringMatching(/.{16,}/));
  fireEvent.click(dialog.getByRole("button", { name: "Save webhook" }));
  await waitFor(() => expect(saves).toBe(1));
});

it("shows why a webhook save was refused and that the secret must be entered again", async () => {
  const slot = projectPage(projectId + "/catalog/issue-triage/1", {
    "webhooks.list": () => [],
    "webhooks.save": () => {
      throw new Error("webhook_limit");
    },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect a repository" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a repository" }));
  fireEvent.change(dialog.getByLabelText("Webhook name"), { target: { value: "Team issues" } });
  fireEvent.change(dialog.getByLabelText("Repository ID"), { target: { value: "123" } });
  fireEvent.change(dialog.getByLabelText("GitHub signing secret"), { target: { value: "PRIVATE_SIGNING_KEY" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save webhook" }));
  expect((await dialog.findByRole("alert")).textContent).toBe(errors.webhook_limit.message);
  expect(dialog.getByText(/secret field was cleared/)).toBeDefined();
  expect(dialog.queryByText(/changed webhook or reused secret/)).toBeNull();
  expect(dialog.getByLabelText("Webhook name")).toHaveProperty("value", "Team issues");
  expect(slot.container.innerHTML).not.toContain("PRIVATE_SIGNING_KEY");
});

it("asks before Cancel or Escape discards webhook setup, and closes an untouched dialog at once", async () => {
  const slot = projectPage(projectId + "/catalog/issue-triage/1", { "webhooks.list": () => [] });
  const open = async () => {
    fireEvent.click(await slot.findByRole("button", { name: "Connect a repository" }));
    return slot.getByRole("dialog", { name: "Connect a repository" });
  };
  const escape = (element: HTMLElement) => fireEvent(element, new Event("cancel", { cancelable: true }));
  escape(await open());
  expect(slot.queryByRole("dialog")).toBeNull();

  const element = await open();
  const dialog = within(element);
  fireEvent.click(dialog.getByRole("button", { name: "Generate secret" }));
  const secret = dialog.getByLabelText("GitHub signing secret");
  for (const leave of [() => escape(element), () => fireEvent.click(dialog.getByRole("button", { name: "Cancel" }))]) {
    leave();
    const confirm = within(slot.getByRole("dialog", { name: "Discard webhook setup?" }));
    expect(confirm.getByText(/including a secret that was not saved/)).toBeDefined();
    fireEvent.click(confirm.getByRole("button", { name: "Keep editing" }));
    expect(slot.queryByRole("dialog", { name: "Discard webhook setup?" })).toBeNull();
    expect(secret).toHaveProperty("value", expect.stringMatching(/.{16,}/));
  }
  escape(element);
  fireEvent.click(slot.getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "webhooks.save")).toBe(false);
});

it("keeps a binding its webhook no longer allows visible and blocks the save", async () => {
  const bound = {
    ...trigger,
    type: "github.issue" as const,
    config: { repositoryId: "999", action: "opened" as const },
    webhookId: "00000000-0000-4000-8000-000000000000",
    enabled: false,
  };
  const slot = projectPage(path + "/edit", {
    "manage.list": () => ({ ...empty, items: [], projectEmpty: false, paused: false }),
    "manage.detail": () => ({ ...detail, trigger: bound, subscriptions: [] }),
  });
  const repository = await slot.findByRole("combobox", { name: "Repository" });
  await waitFor(() => expect(repository).toHaveProperty("value", "999"));
  expect(slot.getByText(/Its webhook no longer allows this repository/)).toBeDefined();
  fireEvent.click(slot.getByRole("button", { name: "Save disabled revision" }));
  expect(await slot.findByText(/no longer allowed by its webhook/)).toBeDefined();
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.edit")).toBe(false);
  // Choosing a connected repository is an explicit rebinding.
  pick(repository, "42");
  expect(repository).toHaveProperty("value", "42");
  expect(slot.queryByText(/Its webhook no longer allows/)).toBeNull();
});
