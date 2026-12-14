// @vitest-environment happy-dom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import type { PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import type { ComponentProps } from "react";
import { afterEach, expect, it } from "vite-plus/test";
import type { Trigger } from "../src/core/model";
import { preset } from "./fixtures";
import { managementContract } from "../src/management-contract";
import { managementHandlers, type ManagementHandlers as Handlers } from "./rpc";
import { type TaskPlan, type TaskReceipt } from "../src/core/tasks";
import type { ActivityItem } from "../src/core/views";
import { Activity } from "../src/ui/activity/activity";
import { Panel } from "../src/ui/triggers/panel";
import { Preview } from "../src/ui/triggers/preview";
import { queries } from "../src/ui/data/queries";
import { projectId, projects, threadOutputs } from "./fixtures";

const trigger: Trigger = {
  id: "trg_demo",
  projectId,
  revision: 2,
  enabled: true,
  name: "watch-codex",
  type: "bb.thread.created",
  config: { providerId: "codex" },
};
const plan: TaskPlan = {
  trackerId: "tracker_demo",
  reference: { id: "7", key: "DEMO-7" },
  title: "Follow up",
  instructions: "Check the logs",
  status: "todo",
  mode: "review",
};

const firing: ActivityItem = {
  eventId: "evt_1",
  revision: 2,
  reason: "matched",
  subject: "thr_1",
  occurredAt: "2026-12-01T00:00:00.000Z",
  firingId: "fire_1",
  data: { providerId: "codex", scope: "root" },
};
const created: TaskReceipt = { state: "created", task: { id: "9", key: "DEMO-9" }, dispatch: null, threadId: null };
const unexpected = () => {
  throw new Error("Unexpected call");
};
const evidence = {
  eventId: "evt_1",
  revision: 2,
  reason: "matched",
  firingId: "fire_1",
  event: null,
  compared: null,
  duplicateCount: 0,
} as const;
const base = managementHandlers({
  "manage.inspect": () => evidence,
  "tasks.projects": () => [{ id: plan.trackerId, prefix: "DEMO", name: "Demo" }],
});

function renderActivity(
  items: ActivityItem[],
  rpc: Partial<Handlers>,
  props: Partial<ComponentProps<typeof Activity>> = {},
) {
  return renderSlot<ComponentProps<typeof Activity>, typeof managementContract>(
    { component: Activity },
    { trigger, readers: [], refresh: () => undefined, plan, ...props },
    {
      experimental_rpcContract: managementContract,
      rpc: { ...base, "manage.activity": () => ({ items, nextCursor: null }), ...rpc },
    },
  );
}

async function expand(slot: ReturnType<typeof renderActivity>) {
  fireEvent.click(await slot.findByRole("button", { name: /Fired/ }));
}

afterEach(() => {
  cleanup();
  queries.clear();
});

it("previews the generated task inline and creates it only on an explicit click, never dispatching", async () => {
  const slot = renderActivity(
    [firing],
    { "tasks.create": () => created },
    {
      plan: { ...plan, title: "Check {{thread.providerId}}", instructions: "Look at {{thread.id}}" },
    },
  );
  expect(await slot.findByText(/Task awaits your review/)).toBeDefined();
  const proposal = within(slot.getByRole("region", { name: "Proposed task" }));
  expect(proposal.getByText("Check codex")).toBeDefined();
  expect(await proposal.findByText(/Look at thr_1/)).toBeDefined();
  expect(proposal.getByText(/No agent starts/)).toBeDefined();
  expect(slot.queryByText("Event ID")).toBeNull();
  expect(slot.inspection.rpcCalls.map(({ method }) => method)).toEqual(["manage.activity"]);
  fireEvent.click(proposal.getByRole("button", { name: "Create task" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "tasks.create",
      input: { projectId, triggerId: trigger.id, revision: 2, eventId: "evt_1", confirm: true },
    }),
  );
  expect(await slot.findByText("Created DEMO-9.")).toBeDefined();
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "tasks.dispatch")).toBe(false);
});

it("edits a one-off title and Markdown description before creating", async () => {
  const slot = renderActivity([firing], { "tasks.create": () => created });
  fireEvent.click(await slot.findByRole("button", { name: "Edit before creating" }));
  const form = within(slot.getByRole("form", { name: "Edit task before creating" }));
  const title = form.getByRole("textbox", { name: "Title" });
  expect(title).toHaveProperty("value", "Follow up");
  fireEvent.change(title, { target: { value: "   " } });
  expect(form.getByRole("button", { name: "Create task" })).toHaveProperty("disabled", true);
  fireEvent.change(title, { target: { value: "Investigate codex now" } });
  fireEvent.change(form.getByRole("textbox", { name: "Description" }), { target: { value: "**Look** at the logs" } });
  fireEvent.click(form.getByRole("button", { name: "Preview" }));
  const rendered = within(form.getByRole("region", { name: "Description preview" }));
  expect(rendered.getByText("**Look** at the logs")).toBeDefined();
  fireEvent.click(form.getByRole("button", { name: "Markdown" }));
  expect(form.getByRole("textbox", { name: "Description" })).toHaveProperty("value", "**Look** at the logs");
  expect(form.getByText(/template is unchanged/)).toBeDefined();
  fireEvent.click(form.getByRole("button", { name: "Create task" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "tasks.create",
      input: {
        projectId,
        triggerId: trigger.id,
        revision: 2,
        eventId: "evt_1",
        confirm: true,
        override: { title: "Investigate codex now", description: "**Look** at the logs" },
      },
    }),
  );
});

it("dismisses a review only after confirmation and keeps dismissed receipts read-only", async () => {
  const dismissed: TaskReceipt = { state: "dismissed", task: null, dispatch: null, threadId: null };
  const slot = renderActivity([firing], { "tasks.dismiss": () => dismissed });
  fireEvent.click(await slot.findByRole("button", { name: "Dismiss" }));
  const dialog = within(slot.getByRole("dialog", { name: "Dismiss this review?" }));
  expect(dialog.getByText(/No task is created/)).toBeDefined();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "tasks.dismiss")).toBe(false);
  fireEvent.click(slot.getByRole("button", { name: "Dismiss" }));
  fireEvent.click(
    within(slot.getByRole("dialog", { name: "Dismiss this review?" })).getByRole("button", { name: "Dismiss" }),
  );
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "tasks.dismiss",
      input: { projectId, triggerId: trigger.id, revision: 2, eventId: "evt_1", confirm: true },
    }),
  );
  cleanup();
  queries.clear();
  const done = renderActivity([{ ...firing, receipt: dismissed }], {});
  expect(await done.findByText("Review dismissed")).toBeDefined();
  expect(done.queryByRole("button", { name: /Create task|Edit before creating|Dismiss|Start agent/ })).toBeNull();
});

it("does not apply a current review plan to older record-only matches", async () => {
  const slot = renderActivity([{ ...firing, revision: 1 }], {});
  await slot.findByRole("button", { name: /Fired/ });
  expect(slot.queryByText("Review closed")).toBeNull();
  expect(slot.queryByRole("region", { name: "Proposed task" })).toBeNull();
});

it("marks closed reviews read-only with their reason", async () => {
  const cases: [ActivityItem, Partial<ComponentProps<typeof Activity>>, string][] = [
    [{ ...firing, revision: 1, taskMode: "review" }, {}, "From an earlier revision."],
    [firing, { trigger: { ...trigger, enabled: false } }, "The trigger is disabled."],
    [firing, { paused: true }, "Recording is paused."],
    [{ ...firing, data: null }, {}, "The event data expired."],
  ];
  for (const [item, props, reason] of cases) {
    const slot = renderActivity([item], {}, props);
    expect(await slot.findByText(`${reason} Read only.`)).toBeDefined();
    expect(slot.queryByRole("region", { name: "Proposed task" })).toBeNull();
    cleanup();
    queries.clear();
  }
});

it("offers no task action for stale, disabled, paused or automatic firings", async () => {
  const cases: [ActivityItem, Partial<ComponentProps<typeof Activity>>][] = [
    [{ ...firing, revision: 1 }, {}],
    [firing, { trigger: { ...trigger, enabled: false } }],
    [firing, { paused: true }],
    [{ ...firing, data: null }, {}],
    [firing, { plan: { ...plan, mode: "automatic" } }],
    [firing, { plan: null }],
    [{ ...firing, receipt: { state: "uncertain", task: null, dispatch: null, threadId: null } }, {}],
  ];
  for (const [item, props] of cases) {
    const slot = renderActivity([item], {}, props);
    await expand(slot);
    await slot.findByText("Historical revision");
    expect(
      slot.queryByRole("button", { name: /Create task|Retry task|Edit before creating|Dismiss|Start agent/ }),
    ).toBeNull();
    cleanup();
    queries.clear();
  }
});

it("separates the result from the firing and links the created task and thread", async () => {
  const slot = renderActivity([{ ...firing, receipt: { ...created, dispatch: "started", threadId: "thr_agent" } }], {});
  expect((await slot.findByRole("link", { name: "DEMO-9" })).getAttribute("href")).toBe(
    "/plugins/tasks/tasks/task/DEMO-9",
  );
  expect(slot.getByText("Created")).toBeDefined();
  expect(slot.getByText(/Agent started/)).toBeDefined();
  expect(slot.getByRole("button", { name: /Fired/, expanded: false })).toBeDefined();
  fireEvent.click(slot.getByRole("button", { name: "Thread" }));
  expect(slot.inspection.navigateCalls).toEqual([{ method: "toThread", threadId: "thr_agent" }]);
});

it("keeps rows compact, shows the recorded skip reason and reveals technical evidence on request", async () => {
  const skipped: ActivityItem = { ...firing, eventId: "evt_2", subject: "thr_2", reason: "mismatch", firingId: null };
  const uncertain: ActivityItem = {
    ...firing,
    eventId: "evt_3",
    subject: "thr_3",
    receipt: { state: "uncertain", task: null, dispatch: null, threadId: null },
  };
  const slot = renderActivity(
    [firing, skipped, uncertain],
    {},
    {
      plan: null,
      readers: [
        {
          subscriptionId: "sub_1",
          triggerId: trigger.id,
          revision: 2,
          projectId,
          pluginId: "dashboard",
          state: "active",
          lastReadAt: null,
        },
      ],
    },
  );
  const skip = await slot.findByRole("button", { name: /Skipped/ });
  expect(within(skip).getByText("A condition did not match")).toBeDefined();
  expect(slot.getAllByRole("button", { name: "Fired root, codex" })).toHaveLength(2);
  expect(slot.getByText("Task outcome unknown")).toBeDefined();
  expect(slot.getByText("Check Tasks before taking further action.")).toBeDefined();
  expect(within(slot.getByLabelText("Current readers")).getByText("dashboard")).toBeDefined();
  expect(slot.queryByText("Event ID")).toBeNull();
  fireEvent.click(skip);
  expect(skip.getAttribute("aria-expanded")).toBe("true");
  expect(await slot.findByText("Event ID")).toBeDefined();
  expect(slot.getByText("Conditions matched")).toBeDefined();
  expect(slot.getByText("Historical revision")).toBeDefined();
});

it("summarizes the detail as when and then, with a human schedule and collapsed technical details", async () => {
  const schedule: Trigger = { ...trigger, type: "cron.tick", config: { cron: "0 9 * * 1-5", timeZone: "UTC" } };
  const next = new Date(Date.now() + 3 * 3_600_000).toISOString();
  const nextRuns = [next, next, next, next, next];
  const slot = renderSlot<PluginNavPanelProps, typeof managementContract>(
    { component: Panel },
    { subPath: `${projectId}/${trigger.id}` },
    {
      experimental_rpcContract: managementContract,
      sdk: { projects: { list: () => Promise.resolve(projects) } },
      rpc: {
        ...base,
        "resources.list": () => ({ items: [] }),
        "resources.save": unexpected,
        "resources.remove": unexpected,
        "manage.list": () => ({
          items: [{ ...schedule, lastFiredAt: null, activeSubscriptions: 0, taskMode: "review" }],
          nextCursor: null,
          projectEmpty: false,
          paused: false,
        }),
        "manage.detail": () => ({
          trigger: schedule,
          plan,
          template: { id: "weekly-maintenance", version: 1 },
          subscriptions: [],
          canDiscard: false,
          paused: false,
          nextRuns,
        }),
        "manage.activity": () => ({ items: [], nextCursor: null }),
      },
    },
  );
  const heading = await slot.findByRole("heading", { level: 2, name: "watch-codex" });
  const detail = within(heading.closest("section") ?? document.body);
  const summary = detail.getByText("When").closest("dl");
  if (!summary) throw new Error("Missing when and then summary");
  expect(summary.textContent).toMatch(/Weekdays at 0?9:00.* \(UTC\)/);
  expect(summary.textContent).toContain("Next run");
  expect(summary.textContent).toContain("Create task Follow up");
  expect(summary.textContent).toContain("after your review");
  expect(summary.textContent).not.toContain("Check the logs");
  const more = detail.getByText("Details").closest<HTMLElement>(".trg-disclosure");
  if (!more) throw new Error("Missing details");

  const disclosure = within(more).getByRole("button", { name: "Details", expanded: false });

  fireEvent.click(disclosure);
  expect(disclosure.getAttribute("aria-expanded")).toBe("true");
  expect(within(more).getByText("Check the logs")).toBeDefined();
  expect(within(more).getByText("weekly-maintenance (version 1)")).toBeDefined();
  expect(within(more).getByText(schedule.name).tagName).toBe("CODE");
  expect(detail.getByText("Enabled")).toBeDefined();
  expect(detail.getByRole("button", { name: "Disable" })).toBeDefined();
  fireEvent.click(detail.getByRole("button", { name: "Subscribers (0)" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({
    options: { subPath: `${projectId}/${trigger.id}/subscribers` },
  });
});

it("dispatches a created task with a confirmed preset", async () => {
  const slot = renderActivity([{ ...firing, receipt: created }], {
    "tasks.presets": () => [preset],
    "tasks.dispatch": () => ({ ...created, dispatch: "pending" }),
  });
  await expand(slot);
  fireEvent.click(slot.getByRole("button", { name: "Start agent" }));
  const dialog = within(slot.getByRole("dialog", { name: "Start an agent for DEMO-9?" }));
  expect(dialog.getByRole("button", { name: "Start agent" })).toHaveProperty("disabled", true);
  fireEvent.change(await dialog.findByRole("combobox", { name: "Preset" }), { target: { value: preset.id } });
  expect(dialog.getByText("Accept edits")).toBeDefined();
  expect(dialog.getByText("New worktree")).toBeDefined();
  expect(slot.inspection.rpcCalls.filter(({ method }) => method === "tasks.presets")).toHaveLength(1);
  fireEvent.click(dialog.getByRole("button", { name: "Start agent" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "tasks.dispatch",
      input: {
        projectId,
        triggerId: trigger.id,
        revision: 2,
        eventId: "evt_1",
        confirm: true,
        presetId: preset.id,
        fingerprint: preset.fingerprint,
      },
    }),
  );
});

it("previews the proposed task as a simulation with no effects", async () => {
  const slot = renderSlot<ComponentProps<typeof Preview>, typeof managementContract>(
    { component: Preview },
    { trigger, reload: () => undefined, plan },
    {
      experimental_rpcContract: managementContract,
      rpc: {
        ...base,
        "manage.test": () => ({
          matched: true,
          outputs: threadOutputs,
          wouldFire: true,
          reason: "matched",
          compared: [],
          revision: 2,
          affectedSubscriptions: [],
          generated: { title: "Follow up", description: "Check the logs" },
        }),
      },
    },
  );
  fireEvent.click(slot.getByRole("button", { name: "Run preview" }));
  const proposal = within(await slot.findByRole("region", { name: "Proposed task" }));
  expect(slot.getByText("Nothing was recorded.")).toBeDefined();
  expect(proposal.getByText("Would wait for your review")).toBeDefined();
  expect(proposal.getByText("Follow up")).toBeDefined();
  expect(await proposal.findByText("Check the logs")).toBeDefined();
  expect(proposal.getByRole("link", { name: "DEMO-7" })).toBeDefined();
  expect(proposal.getByText(/created no task/)).toBeDefined();
  expect(slot.inspection.rpcCalls.map(({ method }) => method)).toEqual(["manage.test"]);
});
