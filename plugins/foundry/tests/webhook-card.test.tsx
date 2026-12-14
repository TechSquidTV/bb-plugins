// @vitest-environment happy-dom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, expect, it } from "vite-plus/test";
import { errors } from "../src/core/errors";
import type { Hook } from "../src/core/webhooks";
import { managementContract } from "../src/management-contract";
import { queries } from "../src/ui/data/queries";
import { WebhookCard } from "../src/ui/webhooks/webhook-card";
import { projectId, projects } from "./fixtures";
import { managementHandlers, type ManagementHandlers as Handlers } from "./rpc";
import { hook } from "./webhook-fixture";

type Props = ComponentProps<typeof WebhookCard>;
const id = "00000000-0000-4000-8000-000000000009";
const scope = { type: "github.issue", projectId, config: { repositoryId: "42" } } as const;
const linked = [
  { id: "trg_1", name: "issues", projectId, enabled: true, archived: false },
  { id: "trg_2", name: "drafts", projectId, enabled: false, archived: false },
];
const github = hook({ label: "Team issues", provider: "github", scopes: [scope] }, { id, generation: 4 });

afterEach(() => {
  cleanup();
  queries.clear();
});

function mount(value: Hook, rpc: Partial<Handlers> = {}) {
  const slot = renderSlot<Props, typeof managementContract>(
    { component: WebhookCard },
    { hook: value, stale: false, projects, projectId },
    { experimental_rpcContract: managementContract, rpc: managementHandlers({ "webhooks.list": () => [], ...rpc }) },
  );
  const calls = (method: string) => slot.inspection.rpcCalls.filter((call) => call.method === method);
  return { slot, calls };
}

it("names the enabled triggers before disabling reception and sends nothing on Cancel", async () => {
  const { slot, calls } = mount(
    { ...github, triggers: linked },
    { "webhooks.enable": ({ id, generation }) => ({ id, generation: generation + 1 }) },
  );
  fireEvent.click(slot.getByRole("button", { name: "Disable webhook" }));
  let dialog = within(await slot.findByRole("dialog", { name: "Disable Team issues?" }));
  expect(dialog.getByText(/disable these triggers until manually reactivated: issues$/)).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
  expect(calls("webhooks.enable")).toEqual([]);

  fireEvent.click(slot.getByRole("button", { name: "Disable webhook" }));
  dialog = within(await slot.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: "Disable" }));
  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
  expect(calls("webhooks.enable")).toEqual([
    { method: "webhooks.enable", input: { id, generation: 4, enabled: false } },
  ]);
});

it("enables reception without activating any trigger", async () => {
  const { slot, calls } = mount(
    { ...github, enabled: false, triggers: linked },
    { "webhooks.enable": ({ id, generation }) => ({ id, generation: generation + 1 }) },
  );
  expect(slot.getByText("Disabled")).toBeDefined();
  fireEvent.click(slot.getByRole("button", { name: "Enable webhook" }));
  const dialog = within(await slot.findByRole("dialog", { name: "Enable Team issues?" }));
  expect(dialog.getByText(/Foundry stay disabled until activated/)).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Enable" }));
  await waitFor(() =>
    expect(calls("webhooks.enable")).toEqual([
      { method: "webhooks.enable", input: { id, generation: 4, enabled: true } },
    ]),
  );
  expect(calls("manage.activation")).toEqual([]);
});

it("offers removal only for a disabled webhook without bound triggers, and confirms it", async () => {
  expect(mount(github).slot.queryByRole("button", { name: "Delete webhook" })).toBeNull();
  cleanup();
  expect(
    mount({ ...github, enabled: false, triggers: linked }).slot.queryByRole("button", { name: "Delete webhook" }),
  ).toBeNull();
  cleanup();
  const { slot, calls } = mount({ ...github, enabled: false }, { "webhooks.remove": () => true });
  fireEvent.click(slot.getByRole("button", { name: "Delete webhook" }));
  const dialog = within(await slot.findByRole("dialog", { name: "Delete Team issues?" }));
  expect(dialog.getByText("Remove this endpoint, its credential and delivery history.")).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Delete" }));
  await waitFor(() =>
    expect(calls("webhooks.remove")).toEqual([{ method: "webhooks.remove", input: { id, generation: 4 } }]),
  );
});

it("keeps a refused removal open with its error and never retries", async () => {
  const { slot, calls } = mount(
    { ...github, enabled: false },
    {
      "webhooks.remove": () => {
        throw new Error("webhook_in_use");
      },
    },
  );
  fireEvent.click(slot.getByRole("button", { name: "Delete webhook" }));
  const dialog = within(await slot.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(calls("webhooks.remove")).toHaveLength(1));
  expect((await slot.findByRole("alert")).textContent).toBe(errors.webhook_in_use.message);
  expect(slot.getByRole("dialog")).toBeDefined();
  expect(calls("webhooks.remove")).toHaveLength(1);
});

it("rotates an enabled signed webhook with an explicit overlap and unchanged access", async () => {
  const { slot, calls } = mount(
    { ...github, triggers: linked },
    { "webhooks.save": ({ target }) => ({ id: target?.id ?? id, generation: 5 }) },
  );
  fireEvent.click(slot.getByRole("button", { name: "Edit or rotate secret" }));
  expect(slot.getByText(/Linked triggers: issues, drafts\./)).toBeDefined();
  const overlap = slot.getByRole("checkbox", { name: /Accept the previous signing key for up to 10 minutes/ });
  expect(overlap).toHaveProperty("checked", false);
  fireEvent.click(overlap);
  const secret = slot.getByLabelText("Replace credential (optional)");
  fireEvent.change(secret, { target: { value: "PRIVATE_ROTATED_KEY_0123" } });
  fireEvent.click(slot.getByRole("button", { name: "Save webhook" }));
  await waitFor(() => expect(calls("webhooks.save")).toHaveLength(1));
  expect(calls("webhooks.save")[0]?.input).toEqual({
    target: { id, generation: 4 },
    settings: { provider: "github", label: "Team issues", scopes: [scope] },
    secret: "PRIVATE_ROTATED_KEY_0123",
    overlap: true,
  });
  expect(secret).toHaveProperty("value", "");
  await waitFor(() => expect(slot.queryByRole("button", { name: "Save webhook" })).toBeNull());
});

it("offers no overlap for a disabled webhook or a bearer token", () => {
  const { slot } = mount({ ...github, enabled: false });
  fireEvent.click(slot.getByRole("button", { name: "Edit or rotate secret" }));
  expect(slot.queryByRole("checkbox", { name: /previous signing key/ })).toBeNull();
  cleanup();
  const bearer = hook({
    label: "Deploys",
    provider: "custom",
    custom: { auth: "bearer", eventName: "type", deliveryId: "id" },
    scopes: [{ type: "custom.webhook", projectId, config: { eventName: "deploy" } }],
  });
  const second = mount(bearer).slot;
  expect(second.getByText("Bearer tokens require manual task review.")).toBeDefined();
  fireEvent.click(second.getByRole("button", { name: "Edit or rotate secret" }));
  expect(second.queryByRole("checkbox", { name: /previous signing key/ })).toBeNull();
});

it("shows the test command for the endpoint and the end of a rotation overlap", () => {
  const { slot } = mount({
    ...github,
    url: "https://gateway.example:8443/hooks/" + id,
    overlapUntil: "2026-12-12T10:10:00.000Z",
  });
  expect(slot.getByText(/Previous key accepted until .*Save another edit to revoke it now\./)).toBeDefined();
  expect(slot.getByText(/node examples\/test-webhook\.ts github/).textContent).toBe(
    `node examples/test-webhook.ts github 'https://gateway.example:8443/hooks/${id}'`,
  );
  expect(slot.queryByText(/Replace GATEWAY_ORIGIN/)).toBeNull();
  expect(slot.getByText("HMAC-SHA256 signatures have no timestamp check.")).toBeDefined();
  cleanup();
  // Without a configured origin, or with one that would break the shell quoting, use a placeholder.
  for (const url of [undefined, "https://gateway.example/it's"]) {
    const { slot } = mount({ ...github, ...(url && { url }) });
    expect(slot.getByText(/node examples\/test-webhook\.ts/).textContent).toBe(
      `node examples/test-webhook.ts github 'GATEWAY_ORIGIN/hooks/${id}'`,
    );
    expect(slot.getByText(/Replace GATEWAY_ORIGIN/)).toBeDefined();
    cleanup();
  }
});

it("explains each recent delivery outcome separately from trigger decisions", () => {
  const at = "2026-12-12T10:00:00.000Z";
  const { slot } = mount({
    ...github,
    refused: 3,
    recent: [
      { at, outcome: "test", type: null, matches: 0 },
      { at, outcome: "ping", type: null, matches: 0 },
      { at, outcome: "accepted", type: "github.issue", matches: 2, previousKey: true },
      { at, outcome: "accepted", type: "github.issue", matches: 0 },
      { at, outcome: "rejected", type: "github.issue", matches: 0 },
      { at, outcome: "duplicate", type: "github.issue", matches: 0 },
      { at, outcome: "error", type: "github.issue", matches: 0, failure: "payload" },
      { at, outcome: "error", type: "github.issue", matches: 0, failure: "capture" },
    ],
  });
  expect(slot.getByText("3 requests refused before verification since reload or rotation.")).toBeDefined();
  expect(slot.getByText("Recent deliveries (8)")).toBeDefined();
  for (const text of [
    "Test authenticated. No trigger evaluated.",
    "GitHub verified the endpoint. No issue was sent.",
    "Check Activity → Event history for matching triggers.",
    "In scope with no matches. Check enabled triggers, pause state and filters.",
    "No allowed project matched this resource or event name.",
    "Already recorded. No new firing.",
    "Invalid JSON or event fields. Check the sender format and mapping.",
    "Capture failed. Check storage and retry.",
  ])
    expect(slot.getByText(text)).toBeDefined();
  expect(slot.getAllByText("Previous key")).toHaveLength(1);
  expect(slot.getByText("2 matches")).toBeDefined();
});

it("says so when no authenticated delivery has arrived", () => {
  const { slot } = mount(github);
  expect(slot.getByText("Recent deliveries (0)")).toBeDefined();
  expect(slot.getByText("No authenticated deliveries yet.")).toBeDefined();
});
