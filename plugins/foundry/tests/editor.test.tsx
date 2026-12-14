// @vitest-environment happy-dom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { triggerSchema, type Trigger } from "../src/core/model";
import { managementContract } from "../src/management-contract";
import { managementHandlers } from "./rpc";
import { sources } from "../src/core/sources";
import { taskPlan, type TaskPlan } from "../src/core/tasks";
import { variableTokenPattern } from "../src/core/variables";
import { validateTemplate } from "../src/core/template";
import { TriggerForm } from "../src/ui/triggers/form/trigger-form";
import { keepDraft } from "../src/ui/shared/settings-handoff";
import { suggestedName, suggestedTask } from "../src/ui/triggers/suggestions";
import { queries, type Result } from "../src/ui/data/queries";
import { embeddedComposer, projects } from "./fixtures";

type Detail = NonNullable<Result<"manage.detail">>;
type Props = ComponentProps<typeof TriggerForm>;
const tracker = { id: "tracker", name: "Demo tasks", prefix: "DEMO" };
const runs = Array.from({ length: 5 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + 7 * i, 9)).toISOString());
const rpc = managementHandlers({
  "resources.list": () => ({ items: [] }),
  "tasks.projects": () => [tracker],
  "tasks.search": () => ({ items: [], nextCursor: null }),
  "manage.nextRuns": () => runs,
  "manage.create": ({ projectId, name, type, config }) =>
    triggerSchema.parse({ id: "trg_new", projectId, name, revision: 1, enabled: false, type, config }),
});

afterEach(() => {
  cleanup();
  queries.clear();
});

function mount(props: Partial<Props> = {}) {
  const onSave = vi.fn<(trigger: Trigger) => void>();
  const slot = renderSlot<Props, typeof managementContract>(
    { component: TriggerForm },
    { projects, initialProject: "proj_demo", onCancel: vi.fn(), onSave, ...props },
    { composer: embeddedComposer, experimental_rpcContract: managementContract, rpc },
  );
  const created = () => slot.inspection.rpcCalls.find(({ method }) => method === "manage.create")?.input;
  return { slot, onSave, created };
}

/**
 * Waits until no query or mutation is in flight and React has rendered the results. It has no
 * deadline of its own, so a slow run waits instead of failing like a timed waitFor.
 */
async function settle() {
  await act(async () => {
    do await new Promise((resolve) => setTimeout(resolve, 0));
    while (queries.isFetching() > 0 || queries.isMutating() > 0);
    // Query results reach observers on the next tick.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function input(field: HTMLElement) {
  if (!(field instanceof HTMLInputElement)) throw new Error("Expected an input");
  return field;
}

function pick(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
  fireEvent.keyDown(field, { key: "Enter" });
}

const plan: TaskPlan = {
  trackerId: tracker.id,
  reference: { id: "1", key: "DEMO-1" },
  title: "Check {{formatted.date}}",
  instructions: "Look",
  status: "todo",
  mode: "automatic",
};

function original(trigger: Trigger, extra: Partial<Detail> = {}): Detail {
  return {
    trigger,
    plan,
    template: { id: "weekly-maintenance", version: 1 },
    canDiscard: false,
    paused: false,
    nextRuns: null,
    subscriptions: [
      {
        subscriptionId: "sub_1",
        projectId: trigger.projectId,
        triggerId: trigger.id,
        revision: trigger.revision,
        pluginId: "dashboard",
        lastReadAt: null,
        state: "active",
      },
    ],
    ...extra,
  };
}

it("suggests readable names from conditions and bounds them", () => {
  expect(suggestedName("", {})).toBe("");
  expect(suggestedName("bb.thread.created", {})).toBe("Thread created");
  expect(suggestedName("bb.thread.failed", { scope: "root", providerId: "codex" })).toBe(
    "Top-level codex thread failed",
  );
  expect(suggestedName("github.issue", { action: "triaged" }, "api-bugs")).toBe("GitHub issue triaged in api-bugs");
  expect(suggestedName("sentry.issue", { action: "resolved" })).toBe("Sentry issue resolved");
  expect(suggestedName("cron.tick", { cron: "0 9 * * 1" })).toMatch(/^Every Monday at 0?9:00/);
  expect(suggestedName("bb.task.changed", { change: "status", status: "in_review" })).toBe("Task moved to In review");
  expect(suggestedName("bb.task.changed", { change: "created", taskId: "t" })).toBe("Watched task created");
  expect(suggestedName("bb.task.changed", {})).toBe("Task changed");
  const long = suggestedName("github.issue", { action: "opened" }, "x".repeat(80));
  expect(long).toHaveLength(64);
  expect(long.endsWith("…")).toBe(true);
});

it.each(sources.map(({ type }) => type))("suggests a valid, specific task for %s", (type) => {
  const { title, instructions } = suggestedTask(type);
  expect(() => validateTemplate(type, { title, instructions })).not.toThrow();
  expect(taskPlan.safeParse({ ...plan, title, instructions }).success).toBe(true);
  expect(instructions).toMatch(variableTokenPattern);
});

it("names a new trigger from its conditions until the name is edited, then keeps the entered name", async () => {
  const { slot, created } = mount();
  const when = within(slot.getByRole("region", { name: "When" }));
  fireEvent.change(when.getByRole("combobox", { name: "Source" }), { target: { value: "bb.thread.failed" } });
  const name = input(slot.getByRole("textbox", { name: "Name" }));
  expect(name.value).toBe("Thread failed");
  expect(name.getAttribute("aria-describedby")).toBeTruthy();
  fireEvent.change(when.getByRole("combobox", { name: "Thread scope" }), { target: { value: "root" } });
  expect(name.value).toBe("Top-level thread failed");

  const then = within(slot.getByRole("group", { name: "Then" }));
  expect(then.getByRole("textbox", { name: "Task title" }).textContent).toContain("failed");
  expect(slot.inspection.composer.draft.text).toContain("Decide whether to retry");

  fireEvent.change(name, { target: { value: "Failures I own" } });
  fireEvent.change(when.getByRole("combobox", { name: "Thread scope" }), { target: { value: "child" } });
  expect(name.value).toBe("Failures I own");
  expect(name.getAttribute("aria-describedby")).toBeNull();
  await then.findByRole("option", { name: "Demo tasks (DEMO)" });
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  await waitFor(() =>
    expect(created()).toMatchObject({
      projectId: "proj_demo",
      name: "failures-i-own",
      displayName: "Failures I own",
      type: "bb.thread.failed",
      config: { scope: "child" },
    }),
  );
});

it("opens a duplicate as an unlocked draft without grants, template pin, ID or activation", async () => {
  const source: Trigger = {
    id: "trg_old",
    projectId: "proj_demo",
    name: "nightly",
    displayName: "Nightly triage",
    revision: 3,
    enabled: true,
    type: "cron.tick",
    config: { cron: "0 9 * * 1", timeZone: "Europe/Paris" },
  };
  const { slot, created, onSave } = mount({ duplicate: original(source) });
  expect(slot.getByRole("heading", { name: "Duplicate trigger" })).toBeDefined();
  const name = input(slot.getByRole("textbox", { name: "Name" }));
  expect(name.value).toBe("Copy of Nightly triage");
  expect(name.readOnly).toBe(false);
  expect(slot.getByRole("combobox", { name: "Source" })).toHaveProperty("value", "cron.tick");
  expect(slot.getByRole("combobox", { name: "Project" })).toHaveProperty("value", "Demo");
  expect(slot.getByText("Create a task")).toBeDefined();
  expect(slot.queryByText(/Revision 3/)).toBeNull();
  const save = slot.getByRole("button", { name: "Save disabled draft" });
  await waitFor(() => expect(save).toHaveProperty("disabled", false));
  fireEvent.click(save);
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(created()).toEqual({
    projectId: "proj_demo",
    name: "copy-of-nightly-triage",
    displayName: "Copy of Nightly triage",
    type: "cron.tick",
    config: { cron: "0 9 * * 1", timeZone: "Europe/Paris" },
    plan: { ...plan, mode: "automatic" },
  });
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.edit" || method === "manage.grant")).toBe(
    false,
  );
});

it("bounds a copied name and clears project-specific choices when the copy changes projects", async () => {
  const source: Trigger = {
    id: "trg_old",
    projectId: "proj_demo",
    name: "watch",
    displayName: "W".repeat(64),
    revision: 1,
    enabled: false,
    type: "bb.task.changed",
    config: { change: "status", taskId: "task_1" },
  };
  const { slot, created } = mount({ duplicate: original(source, { template: null, subscriptions: [] }) });
  const name = input(slot.getByRole("textbox", { name: "Name" }));
  expect(name.value).toHaveLength(64);
  expect(name.value.startsWith("Copy of W")).toBe(true);
  expect(name.value.endsWith("…")).toBe(true);
  pick(slot.getByRole("combobox", { name: "Project" }), "Other");
  expect(slot.getByText("Create a task")).toBeDefined();
  await settle();
  expect(slot.getByRole("combobox", { name: "Linked tracker" })).toHaveProperty("value", tracker.id);
  expect(slot.queryByText(/DEMO-1/)).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Save disabled draft" }));
  await settle();
  expect(created()).toMatchObject({
    projectId: "proj_other",
    type: "bb.task.changed",
    config: { change: "status" },
    plan: { trackerId: tracker.id, reference: null, title: plan.title, mode: "automatic" },
  });
});

it("restores a duplicate after a settings visit", () => {
  const source: Trigger = {
    id: "trg_old",
    projectId: "proj_demo",
    name: "watch",
    revision: 1,
    enabled: false,
    type: "bb.thread.created",
    config: {},
  };
  const duplicate = original(source, { plan: null, template: null, subscriptions: [] });
  const first = mount({ duplicate });
  fireEvent.change(first.slot.getByRole("textbox", { name: "Name" }), { target: { value: "Kept" } });
  keepDraft();
  first.slot.lifecycle.unmount();
  const second = mount({ duplicate });
  expect(second.slot.getByRole("textbox", { name: "Name" })).toHaveProperty("value", "Kept");
});
