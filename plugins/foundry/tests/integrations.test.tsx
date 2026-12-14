// @vitest-environment happy-dom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { managementContract } from "../src/management-contract";
import { managementHandlers, type ManagementHandlers as Handlers } from "./rpc";
import { hook, hookFixtures } from "./webhook-fixture";
import { queries } from "../src/ui/data/queries";
import { Panel } from "./panel-fixture";
import { integrationsPath, parseRoute } from "../src/ui/data/routes";
import type { IntegrationId } from "../src/ui/integrations/registry";
import type { PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import { projects } from "./fixtures";

type Item = { id?: string; label: string; config: Record<string, string> };
const sdk = { projects: { list: () => Promise.resolve(projects) } };

afterEach(() => {
  cleanup();
  queries.clear();
});

function mount(
  provider: IntegrationId | undefined,
  rpc: Partial<Handlers> = {},
  projectId: string | null = "proj_demo",
) {
  const saved = new Map<string, Item[]>();
  const key = (projectId: string, type: string) => `${projectId}:${type}`;
  const handlers = managementHandlers({
    "webhooks.save": () => {
      throw new Error("unexpected save");
    },
    "webhooks.enable": () => {
      throw new Error("unexpected enable");
    },
    "webhooks.remove": () => {
      throw new Error("unexpected remove");
    },
    "webhooks.list": () =>
      hookFixtures({
        github: { configured: false, lastVerifiedAt: null, lastErrorAt: null },
        sentry: { configured: true, lastVerifiedAt: "2026-12-12T10:00:00.000Z", lastErrorAt: null },
      }),
    "feed.pending": () => ({ pending: 0 }),
    "tasks.projects": () => [{ id: "tracker", name: "Demo tasks", prefix: "DEMO" }],
    "resources.list": ({ projectId, type }) => ({ items: saved.get(key(projectId, type)) ?? [] }),
    "resources.save": ({ projectId, type, label, config }) => {
      const id = `res_${saved.size + 1}`;
      saved.set(key(projectId, type), [...(saved.get(key(projectId, type)) ?? []), { id, label, config }]);
      return { id };
    },
    "resources.remove": ({ projectId, id }) => {
      for (const [name, items] of saved)
        if (name.startsWith(projectId + ":"))
          saved.set(
            name,
            items.filter((item) => item.id !== id),
          );
      return { removed: true };
    },
    ...rpc,
  });
  const slot = renderSlot<PluginNavPanelProps, typeof managementContract>(
    { component: Panel },
    { subPath: integrationsPath(projectId, provider) },
    { experimental_rpcContract: managementContract, rpc: handlers, sdk, context: { projectId } },
  );
  return { slot, saved, key };
}

function paste(input: HTMLElement, text: string) {
  return fireEvent.paste(input, {
    clipboardData: { getData: (format: string) => (format === "text/plain" ? text : "") },
  });
}

it("does not assume the first project on independent entry", async () => {
  const { slot } = mount("github", {}, null);
  expect(await slot.findByText("Select a BB project to configure this integration.")).toBeDefined();
  expect(
    slot.inspection.rpcCalls.some(({ method }) => method === "resources.list" || method === "tasks.projects"),
  ).toBe(false);
  expect(slot.queryByText("Saved projects")).toBeNull();
});

it("browses integrations by project with one delivery lookup and no per-provider directory queries", async () => {
  const { slot } = mount(undefined);
  expect(await slot.findByRole("button", { name: "Review GitHub" })).toBeDefined();
  expect(slot.getByRole("button", { name: "Manage Sentry" })).toBeDefined();
  expect(slot.getByRole("button", { name: "Set up Custom webhook" })).toBeDefined();
  expect(slot.inspection.rpcCalls.filter((call) => call.method === "webhooks.list")).toHaveLength(1);
  expect(slot.inspection.rpcCalls.some((call) => call.method === "resources.list")).toBe(false);
  const search = slot.getByRole("searchbox", { name: "Search integrations" });
  fireEvent.change(search, { target: { value: "pull request" } });
  expect(slot.queryByText("Sentry")).toBeNull();
  fireEvent.change(slot.getByLabelText("Connection status"), { target: { value: "connected" } });
  fireEvent.click(slot.getByRole("button", { name: "Clear filters" }));
  fireEvent.click(slot.getByRole("button", { name: "Manage Sentry" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({
    options: { subPath: "proj_demo/catalog/integrations/sentry" },
  });
  expect(parseRoute("catalog/integrations/other")).toBeNull();
  expect(parseRoute("catalog/integrations/github/extra")).toBeNull();
});

it("tells missing Tasks access apart from an unlinked tracker", async () => {
  const unavailable = mount("tasks", {
    "tasks.projects": () => {
      throw new Error("boom");
    },
  });
  expect(await unavailable.slot.findByText("Actions unavailable")).toBeDefined();
  expect(unavailable.slot.getByText("Publisher unknown")).toBeDefined();
  cleanup();
  queries.clear();
  const unlinked = mount("tasks", { "tasks.projects": () => [] });
  expect(await unlinked.slot.findByText("No linked tracker")).toBeDefined();
});

it("saves, validates and removes named repository IDs per project", async () => {
  const { slot, saved, key } = mount("github");
  const github = within(
    (await slot.findByText("Saved repositories")).closest<HTMLElement>(".trg-disclosure") ?? slot.container,
  );
  fireEvent.click(github.getByRole("button", { name: /Saved repositories/, expanded: false }));
  fireEvent.click(await github.findByRole("button", { name: "Add repository" }));
  const form = within(github.getByRole("form", { name: "Save a repository" }));
  fireEvent.click(form.getByRole("button", { name: "Save repository" }));
  expect(form.getByRole("textbox", { name: "Name" }).getAttribute("aria-invalid")).toBe("true");
  expect(form.getByRole("textbox", { name: "Repository ID" }).getAttribute("aria-invalid")).toBe("true");
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "resources.save")).toBe(false);

  fireEvent.change(form.getByRole("textbox", { name: "Name" }), { target: { value: " api-bugs " } });
  expect(paste(form.getByRole("textbox", { name: "Repository ID" }), "https://api.github.com/repositories/42")).toBe(
    false,
  );
  fireEvent.click(form.getByRole("button", { name: "Save repository" }));
  expect(await github.findByText("api-bugs")).toBeDefined();
  expect(slot.inspection.rpcCalls).toContainEqual({
    method: "resources.save",
    input: { projectId: "proj_demo", type: "github.issue", label: "api-bugs", config: { repositoryId: "42" } },
  });
  expect(saved.get(key("proj_demo", "github.issue"))).toHaveLength(1);
  expect(github.getByText("Saved api-bugs.")).toBeDefined();

  // The same IDs cannot be saved twice.
  fireEvent.click(github.getByRole("button", { name: "Add repository" }));
  const again = within(github.getByRole("form", { name: "Save a repository" }));
  fireEvent.change(again.getByRole("textbox", { name: "Name" }), { target: { value: "copy" } });
  fireEvent.change(again.getByRole("textbox", { name: "Repository ID" }), { target: { value: "42" } });
  fireEvent.click(again.getByRole("button", { name: "Save repository" }));
  expect(again.getByRole("alert").textContent).toBe("Already saved as api-bugs.");
  fireEvent.click(again.getByRole("button", { name: "Cancel" }));

  fireEvent.click(github.getByRole("button", { name: "Remove api-bugs" }));
  await vi.waitFor(() => expect(github.queryByText("api-bugs")).toBeNull());
  expect(slot.inspection.rpcCalls).toContainEqual({
    method: "resources.remove",
    input: { projectId: "proj_demo", id: "res_1" },
  });
  expect(slot.inspection.rpcCalls.filter(({ method }) => method === "resources.list").length).toBe(3);
});

it("saves a Sentry project suggested by an existing trigger and scopes lists to the chosen project", async () => {
  const installationId = "00000000-0000-4000-8000-000000000001";
  const { slot } = mount("sentry", {
    "resources.list": ({ projectId, type }) => ({
      items:
        type === "sentry.issue" && projectId === "proj_demo"
          ? [{ label: "backend", config: { installationId, sentryProjectId: "9" } }]
          : [],
    }),
  });
  const sentry = within(
    (await slot.findByText("Saved projects")).closest<HTMLElement>(".trg-disclosure") ?? slot.container,
  );
  fireEvent.click(sentry.getByRole("button", { name: /Saved projects/, expanded: false }));
  expect(await sentry.findByText(/used by a trigger/)).toBeDefined();
  fireEvent.click(sentry.getByRole("button", { name: "Save backend" }));
  await vi.waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "resources.save",
      input: {
        projectId: "proj_demo",
        type: "sentry.issue",
        label: "backend",
        config: { installationId, sentryProjectId: "9" },
      },
    }),
  );

  const project = slot.getByRole("combobox", { name: "Project" });
  fireEvent.click(project);
  fireEvent.click(slot.getByRole("option", { name: "Other" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({
    options: { subPath: "proj_other/catalog/integrations/sentry" },
  });
  slot.lifecycle.rerender(<Panel subPath="proj_other/catalog/integrations/sentry" />);
  await vi.waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "resources.list",
      input: { projectId: "proj_other", type: "sentry.issue" },
    }),
  );
  expect(slot.inspection.rpcCalls.some((call) => call.method === "tasks.projects")).toBe(false);
  await vi.waitFor(() => expect(slot.queryByText("backend")).toBeNull());
});

it("copies the public routing path without guessing a host or including credentials", async () => {
  const { slot } = mount("github");
  const [copy] = await slot.findAllByRole("button", { name: "Copy endpoint path" });
  if (!copy) throw new Error("Missing path");
  fireEvent.click(copy);
  await vi.waitFor(() =>
    expect(slot.inspection.experimental_clipboardWrites).toContainEqual({
      text: "/hooks/00000000-0000-4000-8000-000000000000",
    }),
  );
  expect(slot.container.textContent).not.toMatch(/https?:\/\//);
});

it("checks delivery on request and on realtime changes without polling", async () => {
  let delivered = false;
  const { slot } = mount("github", {
    "webhooks.list": () =>
      hookFixtures({
        github: { configured: true, lastVerifiedAt: delivered ? "2026-12-12T10:00:00.000Z" : null, lastErrorAt: null },
        sentry: { configured: true, lastVerifiedAt: null, lastErrorAt: null },
      }),
  });
  const github = within(
    (await slot.findByText("github", { selector: ".trg-hook-card strong" })).closest(".trg-hook-card") ??
      slot.container,
  );
  expect(await github.findByText("Awaiting first event")).toBeDefined();

  const count = () => slot.inspection.rpcCalls.filter(({ method }) => method === "webhooks.list").length;
  expect(count()).toBe(1);
  delivered = true;
  fireEvent.click(slot.getByRole("button", { name: "Check again" }));
  expect(await github.findByText(/^Verified/)).toBeDefined();
  expect(count()).toBe(2);
  delivered = false;
  await slot.behavior.emitRealtime("changed", null);
  expect(await github.findByText("Awaiting first event")).toBeDefined();
  await act(async () => {
    await new Promise((done) => setTimeout(done, 50));
  });
  expect(count()).toBe(3);
});

it("keeps readiness unknown when the health check fails", async () => {
  const { slot } = mount("github", {
    "webhooks.list": () => {
      throw new Error("boom");
    },
  });
  expect(await slot.findByText("Could not check webhook delivery status.")).toBeDefined();
  expect(slot.queryByText("Secret needed")).toBeNull();
});

it("labels cached verification as stale after a failed refresh and recovers on retry", async () => {
  let failed = false;
  const { slot } = mount("github", {
    "webhooks.list": () => {
      if (failed) throw new Error("offline");
      const health = { configured: true, lastVerifiedAt: "2026-12-12T10:00:00.000Z", lastErrorAt: null };
      return hookFixtures({ github: health, sentry: health });
    },
  });
  const github = within(
    (await slot.findByText("github", { selector: ".trg-hook-card strong" })).closest(".trg-hook-card") ??
      slot.container,
  );
  await github.findByText(/^Verified/);
  failed = true;
  fireEvent.click(slot.getByRole("button", { name: "Check again" }));
  await github.findByText(/Status out of date/);
  expect(github.queryByText(/^Verified/)).toBeNull();
  failed = false;
  fireEvent.click(slot.getByRole("button", { name: "Retry" }));
  await github.findByText(/^Verified/);
});

it.each(["success", "failure"])("keeps webhook credentials out of both caches on %s", async (outcome) => {
  const target = { id: "00000000-0000-4000-8000-000000000003", generation: 1 };
  const save = vi.fn<Handlers["webhooks.save"]>(() => {
    if (outcome === "failure") throw new Error("save refused");
    return target;
  });
  const { slot } = mount("github", { "webhooks.list": () => [], "webhooks.save": save });
  await slot.findByText("Connections in Demo");
  fireEvent.click(slot.getByRole("button", { name: "Connect a repository" }));
  const password = slot.getByLabelText("GitHub signing secret");
  expect(password.getAttribute("type")).toBe("password");
  fireEvent.change(slot.getByLabelText("Webhook name"), { target: { value: "Team issues" } });
  fireEvent.change(slot.getByLabelText("Repository ID"), { target: { value: "123" } });
  fireEvent.change(password, { target: { value: "PRIVATE_SIGNING_KEY" } });
  fireEvent.click(slot.getByRole("button", { name: "Save webhook" }));
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]?.[0]).toEqual({
    settings: {
      label: "Team issues",
      provider: "github",
      scopes: [{ projectId: "proj_demo", type: "github.issue", config: { repositoryId: "123" } }],
    },
    secret: "PRIVATE_SIGNING_KEY",
  });
  expect(password).toHaveProperty("value", "");
  if (outcome === "failure") await slot.findByText(/Could not save/);
  else await vi.waitFor(() => expect(slot.queryByLabelText("GitHub signing secret")).toBeNull());
  cleanup();
  expect(JSON.stringify(queries.getQueriesData({}))).not.toContain("PRIVATE_SIGNING_KEY");
  expect(queries.getMutationCache().getAll()).toHaveLength(0);
});

it("defaults to Standard Webhooks and resets the credential when switching authentication", async () => {
  const save = vi.fn<Handlers["webhooks.save"]>(() => ({ id: "00000000-0000-4000-8000-000000000003", generation: 1 }));
  const { slot } = mount("custom", { "webhooks.list": () => [], "webhooks.save": save });
  await slot.findByText("Connections in Demo");
  fireEvent.click(slot.getByRole("button", { name: "Connect an event" }));
  const auth = slot.getByLabelText("Authentication");
  expect(auth).toHaveProperty("value", "standard");
  expect(slot.queryByLabelText("Unique delivery ID path")).toBeNull();
  fireEvent.change(slot.getByLabelText("Signing secret"), { target: { value: "old-key" } });
  fireEvent.change(auth, { target: { value: "bearer" } });
  const token = slot.getByLabelText("Bearer token");
  expect(token).toHaveProperty("value", "");
  fireEvent.change(token, { target: { value: "PRIVATE_TEST_TOKEN" } });
  fireEvent.change(slot.getByLabelText("Webhook name"), { target: { value: "Deploy" } });
  fireEvent.change(slot.getByLabelText("Event name"), { target: { value: "release" } });
  fireEvent.change(slot.getByLabelText("Status path (optional)"), { target: { value: "data.status" } });
  fireEvent.click(slot.getByRole("button", { name: "Save webhook" }));
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]?.[0]).toEqual({
    settings: {
      label: "Deploy",
      provider: "custom",
      custom: { auth: "bearer", eventName: "type", deliveryId: "id", status: "data.status" },
      scopes: [{ projectId: "proj_demo", type: "custom.webhook", config: { eventName: "release" } }],
    },
    secret: "PRIVATE_TEST_TOKEN",
  });
  expect(JSON.stringify(queries.getQueriesData({}))).not.toContain("PRIVATE_TEST_TOKEN");
});

it("previews mapped fields locally and generates a write-only Standard Webhooks key", async () => {
  const { slot } = mount("custom", { "webhooks.list": () => [] });
  await slot.findByText("Connections in Demo");
  fireEvent.click(slot.getByRole("button", { name: "Connect an event" }));
  fireEvent.click(slot.getByRole("button", { name: "Generate secret" }));
  const field = slot.getByLabelText("Signing secret");
  if (!(field instanceof HTMLInputElement)) throw new Error("Missing password field");
  expect(field.value).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
  fireEvent.click(slot.getByText("Preview JSON mapping"));
  const sample = slot.getByLabelText("Sample JSON");
  fireEvent.change(sample, {
    target: { value: JSON.stringify({ type: "deploy", nested: { build: 42 }, private: "PRIVATE_SAMPLE" }) },
  });
  fireEvent.change(slot.getByLabelText("Value path (optional)"), { target: { value: "nested.build" } });
  expect(slot.getByText(/"value": "42"/).textContent).not.toContain("PRIVATE_SAMPLE");
  expect(slot.getByText(/outside the allowed list/)).toBeDefined();
  expect(JSON.stringify(queries.getQueriesData({}))).not.toContain("PRIVATE_SAMPLE");
  expect(JSON.stringify(queries.getQueriesData({}))).not.toContain(field.value);
  fireEvent.click(slot.getByRole("button", { name: "Clear sample" }));
  expect(sample).toHaveProperty("value", "");
});

it("allows explicit GitHub event families on the same repository and endpoint", async () => {
  const save = vi.fn<Handlers["webhooks.save"]>(() => ({ id: "00000000-0000-4000-8000-000000000003", generation: 1 }));
  const { slot } = mount("github", { "webhooks.list": () => [], "webhooks.save": save });
  await slot.findByText("Connections in Demo");
  fireEvent.click(slot.getByRole("button", { name: "Connect a repository" }));
  fireEvent.change(slot.getByLabelText("Webhook name"), { target: { value: "Repository" } });
  fireEvent.click(slot.getByRole("button", { name: "Generate secret" }));
  fireEvent.click(slot.getByRole("button", { name: "Allow another repository or event family" }));
  const select = within(slot.container).getAllByLabelText("GitHub events")[1];
  if (!select) throw new Error("Missing event family selector");
  fireEvent.change(select, { target: { value: "github.pull_request" } });
  for (const field of within(slot.container).getAllByLabelText("Repository ID"))
    fireEvent.change(field, { target: { value: "91" } });
  fireEvent.click(slot.getByRole("button", { name: "Save webhook" }));
  // The generated secret was never copied, so the first Save only asks.
  expect(await slot.findByText(/has not been copied/)).toBeDefined();
  fireEvent.click(slot.getByRole("button", { name: "Save webhook" }));
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]?.[0].settings.scopes).toEqual(
    ["github.issue", "github.pull_request"].map((type) => ({
      type,
      projectId: "proj_demo",
      config: { repositoryId: "91" },
    })),
  );
});

it("validates every access row and keeps row identity when one is removed", async () => {
  const save = vi.fn<Handlers["webhooks.save"]>(() => ({ id: "00000000-0000-4000-8000-000000000004", generation: 1 }));
  const { slot } = mount("github", { "webhooks.list": () => [], "webhooks.save": save });
  await slot.findByText("Connections in Demo");
  fireEvent.click(slot.getByRole("button", { name: "Connect a repository" }));
  fireEvent.change(slot.getByLabelText("Webhook name"), { target: { value: "Repository" } });
  fireEvent.change(slot.getByLabelText("GitHub signing secret"), { target: { value: "fixture-secret-123" } });
  fireEvent.click(slot.getByRole("button", { name: "Allow another repository or event family" }));
  const [first, second] = within(slot.container).getAllByLabelText("Repository ID");
  if (!first || !second) throw new Error("Missing repository fields");
  fireEvent.change(first, { target: { value: "91" } });
  fireEvent.change(second, { target: { value: "not-a-number" } });
  fireEvent.click(slot.getByRole("button", { name: "Save webhook" }));
  expect(await slot.findByRole("alert")).toBeDefined();
  expect(first.getAttribute("aria-invalid")).toBe("false");
  expect(second.getAttribute("aria-invalid")).toBe("true");
  expect(save).not.toHaveBeenCalled();
  const [removeFirst] = slot.getAllByRole("button", { name: "Remove access" });
  if (!removeFirst) throw new Error("Missing remove button");
  fireEvent.click(removeFirst);
  expect(within(slot.container).getAllByLabelText("Repository ID")).toEqual([second]);
});

it("connects Sentry projects from the integration detail without asking for IDs or a secret", async () => {
  const connect = vi.fn<Handlers["sentry.connect"]>(() => ({
    webhook: { id: "00000000-0000-4000-8000-000000000004", generation: 2 },
    installationId: "b2ad44c3-f121-4e32-aad0-9691d1526b4f",
    created: true,
    projects: [{ id: "007", slug: "web" }],
  }));
  const { slot } = mount("sentry", {
    "webhooks.list": () => [],
    "sentry.organizations": () => ({
      gatewayOrigin: "https://hooks.test",
      organizations: [{ slug: "acme", name: "Acme" }],
    }),
    "sentry.projects": () => ({ projects: [{ id: "007", slug: "web", name: "Web" }] }),
    "sentry.connect": connect,
  });
  await slot.findByText("Connections in Demo");
  expect(slot.queryByRole("button", { name: "New Sentry webhook" })).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Connect a Sentry project" }));
  const form = within(await slot.findByRole("group", { name: "Connect a Sentry project to Demo" }));
  expect(form.queryByLabelText(/Installation UUID|Sentry project ID|secret/i)).toBeNull();
  const field = await form.findByRole("combobox", { name: "Sentry project" });
  await vi.waitFor(() => expect(field.getAttribute("placeholder")).toBe("Search projects by name"));
  fireEvent.change(field, { target: { value: "web" } });
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.click(form.getByRole("button", { name: "Connect" }));
  await vi.waitFor(() =>
    expect(connect.mock.calls[0]?.[0]).toEqual({
      projectId: "proj_demo",
      organization: "acme",
      sentryProjectIds: ["007"],
    }),
  );
  await vi.waitFor(() => expect(slot.queryByRole("group", { name: /Connect a Sentry project/ })).toBeNull());
  // Names come from connecting, so there is no form to type Sentry IDs into.
  const saved = within(
    (await slot.findByText("Saved projects")).closest<HTMLElement>(".trg-disclosure") ?? slot.container,
  );
  fireEvent.click(saved.getByRole("button", { name: /Saved projects/, expanded: false }));
  expect(saved.queryByRole("button", { name: /Add project/ })).toBeNull();
});

it("edits a Sentry webhook by removing access, never by typing IDs", async () => {
  const installationId = "b2ad44c3-f121-4e32-aad0-9691d1526b4f";
  const scope = (sentryProjectId: string) =>
    ({ projectId: "proj_demo", type: "sentry.issue", config: { installationId, sentryProjectId } }) as const;
  const save = vi.fn<Handlers["webhooks.save"]>(({ target }) => ({ id: target?.id ?? "", generation: 2 }));
  const { slot } = mount("sentry", {
    "webhooks.list": () => [
      hook(
        { label: "Sentry acme", provider: "sentry", scopes: [scope("7"), scope("42")] },
        {
          enabled: false,
          triggers: [
            { id: "trg_1", name: "crashes", projectId: "proj_demo", enabled: true, archived: false },
            { id: "trg_2", name: "elsewhere", projectId: "proj_other", enabled: true, archived: false },
            { id: "trg_3", name: "retired", projectId: "proj_demo", enabled: false, archived: true },
          ],
        },
      ),
    ],
    "webhooks.save": save,
  });
  fireEvent.click(await slot.findByRole("button", { name: "Edit or rotate secret" }));
  const editor = within(slot.getByRole("group", { name: "Edit Sentry webhook" }));
  expect(editor.queryByLabelText(/Installation UUID|Sentry project ID/)).toBeNull();
  expect(editor.queryByRole("button", { name: /Allow another/ })).toBeNull();
  expect(within(editor.getByRole("list", { name: "Allowed Sentry projects" })).getAllByRole("listitem")).toHaveLength(
    2,
  );
  fireEvent.click(editor.getByRole("button", { name: "Remove access to Sentry project 42" }));
  // The last project cannot be removed: a webhook allows at least one.
  expect(editor.queryByRole("button", { name: /Remove access/ })).toBeNull();
  // Dropping access disables triggers, so the save names what is removed and asks first.
  fireEvent.click(editor.getByRole("button", { name: "Save webhook" }));
  let confirm = within(slot.getByRole("dialog", { name: "Remove access from Sentry acme?" }));
  expect(confirm.getByRole("listitem").textContent).toContain("42");
  expect(confirm.getByText(/Linked triggers in this project: crashes\./)).toBeDefined();
  fireEvent.click(confirm.getByRole("button", { name: "Cancel" }));
  expect(slot.queryByRole("dialog")).toBeNull();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(editor.getByRole("button", { name: "Save webhook" }));
  confirm = within(slot.getByRole("dialog", { name: "Remove access from Sentry acme?" }));
  fireEvent.click(confirm.getByRole("button", { name: "Remove access and save" }));
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]?.[0]).toEqual({
    target: { id: "00000000-0000-4000-8000-000000000009", generation: 1 },
    settings: { label: "Sentry acme", provider: "sentry", scopes: [scope("7")] },
  });
});

it("keeps the editor on its original project until discarding and clears it on a confirmed provider switch", async () => {
  const { slot } = mount("github");
  fireEvent.click(await slot.findByRole("button", { name: "Connect a repository" }));
  fireEvent.change(slot.getByLabelText("Webhook name"), { target: { value: "Production triage" } });
  fireEvent.click(slot.getByRole("button", { name: "Back to Integrations" }));
  fireEvent.click(slot.getByRole("button", { name: "Keep editing" }));
  expect(slot.getByLabelText("Webhook name")).toHaveProperty("value", "Production triage");
  slot.lifecycle.rerender(<Panel subPath="proj_other/catalog/integrations/custom" />);
  expect(slot.getByRole("dialog", { name: "Discard unsaved changes?" })).toBeDefined();
  expect(slot.getByText("Connections in Demo")).toBeDefined();
  fireEvent.click(slot.getByRole("button", { name: "Discard changes" }));
  fireEvent.click(await slot.findByRole("button", { name: "Connect an event" }));
  expect(slot.getByLabelText("Webhook name")).toHaveProperty("value", "");
  expect(slot.getByText("Connections in Other")).toBeDefined();
});

it("clears a pending Sentry selection when switching BB projects", async () => {
  const { slot } = mount("sentry", {
    "webhooks.list": () => [],
    "sentry.organizations": () => ({
      gatewayOrigin: "https://hooks.test",
      organizations: [{ slug: "acme", name: "Acme" }],
    }),
    "sentry.projects": () => ({ projects: [{ id: "007", slug: "web", name: "Web" }] }),
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect a Sentry project" }));
  const field = await slot.findByRole("combobox", { name: "Sentry project" });
  await vi.waitFor(() => expect(field.getAttribute("placeholder")).toBe("Search projects by name"));
  fireEvent.change(field, { target: { value: "web" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(slot.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false);
  fireEvent.click(slot.getByRole("combobox", { name: "Project" }));
  fireEvent.click(slot.getByRole("option", { name: "Other" }));
  expect(slot.inspection.navigateCalls).toHaveLength(0);
  fireEvent.click(slot.getByRole("button", { name: "Discard changes" }));
  slot.lifecycle.rerender(<Panel subPath="proj_other/catalog/integrations/sentry" />);
  fireEvent.click(await slot.findByRole("button", { name: "Connect a Sentry project" }));
  expect(await slot.findByRole("button", { name: "Connect" })).toHaveProperty("disabled", true);
  expect(slot.inspection.rpcCalls.some((call) => call.method === "sentry.connect")).toBe(false);
});

it("counts a shared repository once, keeps separate event grants and excludes other projects", async () => {
  const { slot } = mount(undefined, {
    "webhooks.list": () => [
      hook({
        label: "Repo",
        provider: "github",
        scopes: [
          { projectId: "proj_demo", type: "github.issue", config: { repositoryId: "42" } },
          { projectId: "proj_demo", type: "github.pull_request", config: { repositoryId: "42" } },
          { projectId: "proj_other", type: "github.issue", config: { repositoryId: "43" } },
        ],
      }),
    ],
  });
  expect(await slot.findByText("1 repository")).toBeDefined();
  expect(slot.queryByText("2 repositories")).toBeNull();
  slot.lifecycle.rerender(<Panel subPath="proj_other/catalog" />);
  const template = (name: string) => within(slot.getByRole("heading", { name }).closest("li") ?? slot.container);
  expect(template("Review new pull requests").getByText("Setup required")).toBeDefined();
  expect(template("Triage new issues").queryByText("Setup required")).toBeNull();
});

it("offers only granted events in When and lets a draft choose an unconnected integration", async () => {
  const { slot } = mount(undefined, {
    "manage.list": () => ({ items: [], nextCursor: null, projectEmpty: true, paused: false }),
  });
  await slot.findByRole("button", { name: "Review GitHub" });
  slot.lifecycle.rerender(<Panel subPath="proj_demo/new" />);
  const source = within(await slot.findByRole("combobox", { name: "Source" }));
  expect(await source.findByRole("option", { name: "GitHub issue" })).toBeDefined();
  expect(source.queryByRole("option", { name: "GitHub pull request" })).toBeNull();
  expect(source.queryByRole("option", { name: "Custom webhook" })).toBeNull();
  fireEvent.change(slot.getByLabelText("Name"), { target: { value: "My draft" } });
  fireEvent.click(slot.getByRole("button", { name: "Browse integrations" }));
  fireEvent.click(slot.getByRole("button", { name: "Choose Custom webhook" }));
  fireEvent.click(slot.getByRole("button", { name: "Custom webhook" }));
  expect(slot.getByLabelText("Name")).toHaveProperty("value", "My draft");
  expect(slot.getByRole("combobox", { name: "Source" })).toHaveProperty("value", "custom.webhook");
  expect(slot.getByRole("button", { name: "Connect an event" })).toBeDefined();
  expect(slot.inspection.navigateCalls).toHaveLength(0);
});

it("opens a disabled integration without enabling shared delivery or exposing another project as connected", async () => {
  const { slot } = mount(undefined, {
    "webhooks.list": () => [
      hook(
        {
          label: "Repo",
          provider: "github",
          scopes: [{ projectId: "proj_demo", type: "github.issue", config: { repositoryId: "42" } }],
        },
        { enabled: false },
      ),
    ],
  });
  fireEvent.click(await slot.findByRole("button", { name: "Enable GitHub" }));
  slot.lifecycle.rerender(<Panel subPath="proj_demo/catalog/integrations/github" />);
  expect(
    slot.getByRole("button", { name: "Enable webhook" }).closest<HTMLElement>(".trg-disclosure")?.dataset["expanded"],
  ).toBe("true");
  slot.lifecycle.rerender(<Panel subPath="proj_other/catalog/integrations" />);
  expect(await slot.findByRole("button", { name: "Set up GitHub" })).toBeDefined();
  expect(slot.inspection.rpcCalls.some((call) => call.method === "webhooks.enable")).toBe(false);
});
