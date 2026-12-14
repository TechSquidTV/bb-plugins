// @vitest-environment happy-dom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { Trigger } from "../src/core/model";
import { managementContract } from "../src/management-contract";
import { managementHandlers, type ManagementHandlers as Handlers } from "./rpc";
import type { TaskPlan } from "../src/core/tasks";
import type { ActivityItem, FeedItem, FeedFilter } from "../src/core/views";
import { Feed } from "../src/ui/activity/feed";
import { queries } from "../src/ui/data/queries";

const projects = [
  { id: "proj_demo", name: "Demo" },
  { id: "proj_other", name: "Other" },
];
const unnamed: Trigger = {
  id: "trg_demo",
  projectId: "proj_demo",
  revision: 2,
  enabled: true,
  name: "watch-codex",
  type: "bb.thread.created",
  config: { providerId: "codex" },
};
const trigger: Trigger = { ...unnamed, displayName: "Watch Codex" };
const other: Trigger = { ...unnamed, id: "trg_other", projectId: "proj_other", name: "nightly" };
const plan: TaskPlan = {
  trackerId: "tracker_demo",
  reference: null,
  title: "Follow up {{thread.providerId}}",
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
const daysAgo = (days: number) => {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return date.toISOString();
};
const base = managementHandlers({
  "manage.inspect": () => ({
    eventId: "evt_1",
    revision: 2,
    reason: "matched",
    firingId: "fire_1",
    event: null,
    compared: null,
    duplicateCount: 0,
  }),
});
const rows: [FeedItem, FeedItem, FeedItem] = [
  { trigger, item: firing, plan, recordedAt: daysAgo(0) },
  { trigger: other, item: { ...firing, reason: "mismatch", firingId: null }, plan: null, recordedAt: daysAgo(1) },
  {
    trigger,
    item: {
      ...firing,
      eventId: "evt_2",
      receipt: { state: "created", task: { id: "9", key: "DEMO-9" }, dispatch: null, threadId: null },
    },
    plan,
    recordedAt: daysAgo(40),
  },
];

function render(
  list: Handlers["feed.list"],
  initial: FeedFilter = { projectId: null, outcome: "all" },
  rpc: Partial<Handlers> = {},
) {
  const openTrigger = vi.fn<(trigger: Trigger) => void>();
  const filters: FeedFilter[] = [];
  function Harness() {
    const [filter, setFilter] = useState(initial);
    return (
      <Feed
        projects={projects}
        filter={filter}
        openTrigger={openTrigger}
        onFilter={(next) => {
          filters.push(next);
          setFilter(next);
        }}
      />
    );
  }
  const slot = renderSlot<object, typeof managementContract>(
    { component: Harness },
    {},
    { experimental_rpcContract: managementContract, rpc: { ...base, ...rpc, "feed.list": list } },
  );
  return { slot, openTrigger, filters };
}
const calls = (slot: ReturnType<typeof render>["slot"], method: string) =>
  slot.inspection.rpcCalls.filter((call) => call.method === method);

afterEach(() => {
  cleanup();
  queries.clear();
});

it("groups recent activity by day with trigger, project, task state and an inline review", async () => {
  const { slot, openTrigger } = render(() => ({
    items: rows,
    nextCursor: null,
    paused: false,
    pending: 1,
    attention: 0,
    projectPending: 1,
  }));
  const today = within(await slot.findByRole("region", { name: "Today" }));
  expect(slot.getByRole("region", { name: "Yesterday" })).toBeDefined();
  expect(slot.getAllByRole("heading", { level: 3 })).toHaveLength(3);
  expect(today.getByText("Demo")).toBeDefined();
  expect(slot.getByRole("button", { name: "Awaiting review 1" })).toBeDefined();
  expect(today.queryByRole("region", { name: "Proposed task" })).toBeNull();
  fireEvent.click(today.getByRole("button", { name: "Review task" }));
  const proposal = within(today.getByRole("region", { name: "Proposed task" }));
  expect(proposal.getByText("Follow up codex")).toBeDefined();
  expect(proposal.getByRole("button", { name: "Create task" })).toBeDefined();
  expect(proposal.getByRole("button", { name: "Edit before creating" })).toBeDefined();
  expect(proposal.getByRole("button", { name: "Dismiss" })).toBeDefined();
  expect(within(slot.getByRole("region", { name: "Yesterday" })).getByText("nightly")).toBeDefined();
  expect(slot.getByRole("link", { name: "DEMO-9" }).getAttribute("href")).toBe("/plugins/tasks/tasks/task/DEMO-9");
  expect(slot.inspection.rpcCalls.map(({ method }) => method)).toEqual(["feed.list"]);
  fireEvent.click(today.getByRole("button", { name: "Watch Codex" }));
  expect(openTrigger).toHaveBeenCalledWith(trigger);
  const toggle = today.getByRole("button", { name: /Fired/ });
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(await slot.findByText("Historical revision")).toBeDefined();
  expect(calls(slot, "manage.inspect")).toEqual([
    { method: "manage.inspect", input: { projectId: "proj_demo", triggerId: trigger.id, eventId: "evt_1" } },
  ]);
});

it("filters by project, source and outcome and opens the review inbox", async () => {
  const { slot, filters } = render(({ outcome }) => ({
    items: [],
    nextCursor: null,
    paused: false,
    pending: outcome === "review" ? 0 : 2,
    attention: 0,
    projectPending: 2,
  }));
  expect(await slot.findByText("No retained activity. Older evidence may have expired.")).toBeDefined();
  fireEvent.change(slot.getByRole("combobox", { name: "Source" }), { target: { value: "cron.tick" } });
  fireEvent.click(await slot.findByRole("button", { name: "Awaiting review 2" }));
  expect(filters).toEqual([
    { projectId: null, outcome: "all", type: "cron.tick" },
    { projectId: null, outcome: "review", type: "cron.tick" },
  ]);
  expect(await slot.findByText("Nothing awaits your review.")).toBeDefined();
  expect(calls(slot, "feed.list").map(({ input }) => input)).toEqual([
    { projectId: null, outcome: "all", limit: 25 },
    { projectId: null, outcome: "all", limit: 25, type: "cron.tick" },
    { projectId: null, outcome: "review", limit: 25, type: "cron.tick" },
  ]);
  fireEvent.change(slot.getByRole("combobox", { name: "Outcome" }), { target: { value: "dismissed" } });
  fireEvent.change(slot.getByRole("combobox", { name: "Source" }), { target: { value: "" } });
  expect(filters.slice(2)).toEqual([
    { projectId: null, outcome: "dismissed", type: "cron.tick" },
    { projectId: null, outcome: "dismissed" },
  ]);
});

it("hides project names inside a project scope and keeps paused reviews read-only", async () => {
  const { slot } = render(
    () => ({ items: [rows[0]], nextCursor: null, paused: true, pending: 0, attention: 0, projectPending: 0 }),
    {
      projectId: "proj_demo",
      outcome: "all",
    },
  );
  expect(await slot.findByText("Recording is paused. Reviews are read-only until you resume.")).toBeDefined();
  expect(slot.getByText("Recording is paused. Read only.")).toBeDefined();
  expect(slot.queryByText("Demo")).toBeNull();
  expect(slot.queryByRole("button", { name: /Create task|Edit before creating|Dismiss/ })).toBeNull();
  expect(calls(slot, "feed.list")[0]?.input).toMatchObject({ projectId: "proj_demo" });
});

it("pages with the cursor and refreshes on request", async () => {
  const { slot } = render(({ cursor }) =>
    cursor
      ? { items: [rows[1]], nextCursor: null, paused: false, pending: 0, attention: 0, projectPending: 0 }
      : { items: [rows[0]], nextCursor: "next", paused: false, pending: 0, attention: 0, projectPending: 0 },
  );
  fireEvent.click(await slot.findByRole("button", { name: "Load more" }));
  expect(await slot.findByText("nightly")).toBeDefined();
  expect(slot.queryByRole("button", { name: "Load more" })).toBeNull();
  expect(calls(slot, "feed.list")[1]?.input).toMatchObject({ cursor: "next" });
  fireEvent.click(slot.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(calls(slot, "feed.list").length).toBeGreaterThanOrEqual(4));
});

it("dismisses from the feed after confirmation and announces the result", async () => {
  const { slot } = render(
    () => ({ items: [rows[0]], nextCursor: null, paused: false, pending: 1, attention: 0, projectPending: 1 }),
    { projectId: null, outcome: "review" },
    {
      "tasks.dismiss": () => ({ state: "dismissed", task: null, dispatch: null, threadId: null }),
    },
  );
  const proposal = within(await slot.findByRole("region", { name: "Proposed task" }));
  fireEvent.click(proposal.getByRole("button", { name: "Dismiss" }));
  expect(calls(slot, "tasks.dismiss")).toEqual([]);
  fireEvent.click(
    within(slot.getByRole("dialog", { name: "Dismiss this review?" })).getByRole("button", { name: "Dismiss" }),
  );
  expect(await slot.findByText("Review dismissed. No task was created.")).toBeDefined();
  expect(calls(slot, "tasks.dismiss")).toEqual([
    {
      method: "tasks.dismiss",
      input: { projectId: "proj_demo", triggerId: trigger.id, revision: 2, eventId: "evt_1", confirm: true },
    },
  ]);
  await waitFor(() => expect(calls(slot, "feed.list").length).toBe(2));
});

it("keeps uncertain, missed, pending and record-only outcomes distinct and scopes the shortcuts", async () => {
  const results: FeedItem[] = [
    {
      ...rows[2],
      plan: null,
      item: { ...firing, revision: 1, runsAgent: true, taskMode: "automatic", receipt: rows[2].item.receipt },
    },
    {
      ...rows[0],
      item: {
        ...firing,
        eventId: "evt_4",
        receipt: { state: "uncertain", task: null, dispatch: null, threadId: null },
      },
    },
    {
      ...rows[0],
      item: { ...firing, eventId: "evt_5", receipt: { state: "pending", task: null, dispatch: null, threadId: null } },
    },
    { ...rows[0], plan: null, item: { ...firing, eventId: "evt_6" } },
  ];
  const { slot, filters } = render(
    ({ outcome }) => ({
      items: outcome === "blocked" ? results.slice(0, 2) : results,
      nextCursor: null,
      paused: false,
      attention: 2,
      pending: 0,
      projectPending: 3,
    }),
    { projectId: "proj_demo", type: "bb.thread.created", outcome: "all" },
  );
  expect(await slot.findByText("Task outcome unknown")).toBeDefined();
  expect(slot.getByText("Task creation pending")).toBeDefined();
  expect(slot.getByText("Recorded only", { selector: "span" })).toBeDefined();
  expect(slot.getByText(/Agent did not start/)).toBeDefined();
  expect(slot.queryByRole("button", { name: /Retry task|Start agent|Review task/ })).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Needs attention 2" }));
  expect(await slot.findByRole("button", { name: "Needs attention 2", pressed: true })).toBeDefined();
  expect(slot.queryByText("Recorded only", { selector: "span" })).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Clear filters" }));
  expect(filters).toEqual([
    { projectId: "proj_demo", type: "bb.thread.created", outcome: "blocked" },
    { projectId: "proj_demo", outcome: "all" },
  ]);
});

it("shows the recording timestamp and preserves one-off edits while a proposal is collapsed", async () => {
  const { slot } = render(() => ({
    items: [rows[0]],
    nextCursor: null,
    paused: false,
    attention: 0,
    pending: 1,
    projectPending: 1,
  }));
  const toggle = await slot.findByRole("button", { name: "Review task" });
  expect(slot.container.querySelector(".trg-event-row time")?.getAttribute("datetime")).toBe(rows[0].recordedAt);
  fireEvent.click(toggle);
  fireEvent.click(slot.getByRole("button", { name: "Edit before creating" }));
  fireEvent.change(slot.getByRole("textbox", { name: "Title" }), { target: { value: "My proposal" } });
  fireEvent.click(toggle);
  expect(slot.queryByRole("textbox", { name: "Title" })).toBeNull();
  fireEvent.click(toggle);
  expect(slot.getByRole("textbox", { name: "Title" })).toHaveProperty("value", "My proposal");
  expect(slot.inspection.rpcCalls.map((call) => call.method)).toEqual(["feed.list"]);
});
