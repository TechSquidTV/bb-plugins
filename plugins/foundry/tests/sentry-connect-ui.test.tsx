// @vitest-environment happy-dom
import { fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vite-plus/test";
import type { Hook } from "../src/core/webhooks";
import { pick, projectId, projectPage, resetPanel } from "./panel-fixture";
import { hook } from "./webhook-fixture";

afterEach(resetPanel);

const installationId = "b2ad44c3-f121-4e32-aad0-9691d1526b4f";
const webhookId = "00000000-0000-4000-8000-000000000007";
const route = projectId + "/catalog/sentry-created/1";

it("connects a Sentry project by choosing it, with nothing to paste", async () => {
  const hooks: Hook[] = [];
  const slot = projectPage(route, {
    "tasks.projects": () => [],
    "webhooks.list": () => hooks,
    "sentry.organizations": () => ({
      gatewayOrigin: "https://hooks.test",
      organizations: [
        { slug: "acme", name: "Acme" },
        { slug: "side", name: "Side project" },
      ],
    }),
    "sentry.projects": ({ organization }) => ({
      projects: organization === "acme" ? [{ id: "007", slug: "web", name: "Web" }] : [],
    }),
    "sentry.connect": ({ sentryProjectIds }) => {
      const scopes = sentryProjectIds.map((sentryProjectId) => ({
        projectId,
        type: "sentry.issue" as const,
        config: { installationId, sentryProjectId },
      }));
      hooks.push(hook({ label: "Sentry acme", provider: "sentry", scopes }, { id: webhookId, enabled: true }));
      return {
        webhook: { id: webhookId, generation: 2 },
        installationId,
        created: true,
        projects: [{ id: "007", slug: "web" }],
      };
    },
  });
  expect(await slot.findByText("No Sentry projects are connected to this project yet.")).toBeDefined();
  fireEvent.click(slot.getByRole("button", { name: "Connect a Sentry project" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a Sentry project" }));
  // No credential, installation UUID or project ID fields.
  expect(dialog.queryByLabelText(/Installation UUID|Sentry project ID|secret/i)).toBeNull();
  fireEvent.change(await dialog.findByLabelText("Sentry organization"), { target: { value: "acme" } });
  const field = await dialog.findByRole("combobox", { name: "Sentry project" });
  await waitFor(() => expect(field.getAttribute("placeholder")).toBe("Search projects by name"));
  pick(field, "web");
  fireEvent.click(dialog.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
  expect(slot.inspection.rpcCalls.find(({ method }) => method === "sentry.connect")).toEqual({
    method: "sentry.connect",
    input: { projectId, organization: "acme", sentryProjectIds: ["007"] },
  });
  expect(await slot.findByRole("button", { name: "Connect another Sentry project" })).toBeDefined();
});

it("explains a missing Sentry CLI and checks again once it is fixed", async () => {
  let installed = false;
  const slot = projectPage(route, {
    "tasks.projects": () => [],
    "webhooks.list": () => [
      hook(
        {
          label: "Sentry acme",
          provider: "sentry",
          scopes: [{ projectId, type: "sentry.issue", config: { installationId, sentryProjectId: "007" } }],
        },
        { id: webhookId, enabled: true },
      ),
    ],
    "sentry.organizations": () => {
      if (!installed) throw new Error("sentry_cli_missing");
      return { gatewayOrigin: "https://hooks.test", organizations: [{ slug: "acme", name: "Acme" }] };
    },
    "sentry.projects": () => ({
      projects: [
        { id: "007", slug: "web", name: "Web" },
        { id: "42", slug: "api", name: "API" },
      ],
    }),
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect another Sentry project" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a Sentry project" }));
  expect(await dialog.findByText("The Sentry CLI is not installed on the BB host.")).toBeDefined();
  expect(dialog.getByText(/cli\.sentry\.dev\/install/)).toBeDefined();
  expect(dialog.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", true);

  installed = true;
  fireEvent.click(dialog.getByRole("button", { name: "Check again" }));
  // A single organization is chosen for you and named, so it is clear where projects come from.
  expect(await dialog.findByText("Acme")).toBeDefined();
  expect(dialog.queryByRole("alert")).toBeNull();
  expect(dialog.queryByLabelText("Sentry organization")).toBeNull();
  const field = await dialog.findByRole("combobox", { name: "Sentry project" });
  await waitFor(() => expect(field.getAttribute("placeholder")).toBe("Search projects by name"));
  fireEvent.click(field);
  expect(await dialog.findByText(/Already connected to/)).toBeDefined();
});

it("collects a missing origin before setup and preserves the selected project", async () => {
  const slot = projectPage(route, {
    "tasks.projects": () => [],
    "webhooks.list": () => [],
    "sentry.organizations": () => ({ gatewayOrigin: null, organizations: [{ slug: "acme", name: "Acme" }] }),
    "sentry.projects": () => ({ projects: [{ id: "007", slug: "web", name: "Web" }] }),
    "sentry.connect": () => {
      throw new Error("sentry_scope_required");
    },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect a Sentry project" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a Sentry project" }));
  const field = await dialog.findByRole("combobox", { name: "Sentry project" });
  await waitFor(() => expect(field.getAttribute("placeholder")).toBe("Search projects by name"));
  pick(field, "web");
  const input = dialog.getByLabelText("Public webhook gateway origin");
  const save = dialog.getByRole("button", { name: "Save gateway and connect" });
  expect(save).toHaveProperty("disabled", true);
  fireEvent.change(input, { target: { value: "https://hooks.test/api" } });
  expect(save).toHaveProperty("disabled", true);
  fireEvent.change(input, { target: { value: "https://hooks.test:8443/" } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "sentry.connect",
      input: { projectId, organization: "acme", sentryProjectIds: ["007"], gatewayOrigin: "https://hooks.test:8443" },
    }),
  );
  const alert = await dialog.findByRole("alert");
  expect(alert.textContent).toContain("lacks permission to create an integration");
  expect(alert.textContent).toContain("org:write");
  expect(within(alert).getByText(/sentry auth refresh --scope/).tagName).toBe("CODE");
});

it("distinguishes an empty organization list from an expired login", async () => {
  const slot = projectPage(route, {
    "tasks.projects": () => [],
    "webhooks.list": () => [],
    "sentry.organizations": () => ({ gatewayOrigin: null, organizations: [] }),
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect a Sentry project" }));
  const dialog = within(slot.getByRole("dialog", { name: "Connect a Sentry project" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("sentry org list");
  expect(dialog.getByRole("button", { name: "Check again" })).toBeDefined();
});

it("shows the named integration and rotation warning before sending approval", async () => {
  const target = { slug: "bb-foundry-00000000-abc123", id: webhookId, installationId };
  const slot = projectPage(route, {
    "tasks.projects": () => [],
    "webhooks.list": () => [],
    "sentry.organizations": () => ({
      gatewayOrigin: "https://hooks.test",
      organizations: [{ slug: "acme", name: "Acme" }],
    }),
    "sentry.projects": () => ({ projects: [{ id: "007", slug: "web", name: "Web" }] }),
    "sentry.connect": ({ rotate }) =>
      rotate
        ? {
            webhook: { id: webhookId, generation: 2 },
            created: false,
            installationId,
            projects: [{ id: "007", slug: "web" }],
          }
        : { rotationRequired: target },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Connect a Sentry project" }));
  const dialog = within(slot.getByRole("dialog"));
  const field = await dialog.findByRole("combobox", { name: "Sentry project" });
  await waitFor(() => expect(field.getAttribute("placeholder")).toBe("Search projects by name"));
  pick(field, "web");
  fireEvent.click(dialog.getByRole("button", { name: "Connect" }));
  const approve = await dialog.findByRole("button", { name: "Rotate secret and connect" });
  expect(dialog.getByRole("alert").textContent).toContain("BB Foundry 00000000");
  expect(dialog.getByRole("alert").textContent).toContain("invalidates the old secret");
  const attempts = () => slot.inspection.rpcCalls.filter(({ method }) => method === "sentry.connect");
  expect(attempts()).toHaveLength(1);
  expect(attempts()[0]?.input).not.toHaveProperty("rotate");
  fireEvent.click(approve);
  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
  expect(attempts()[1]?.input).toMatchObject({ rotate: target });
});
