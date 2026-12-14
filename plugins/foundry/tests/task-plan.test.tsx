// @vitest-environment happy-dom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, within } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { suggestedTask } from "../src/ui/triggers/suggestions";
import { resolveOutputs } from "../src/core/outputs";
import { managementContract } from "../src/management-contract";
import { managementHandlers, type ManagementHandlers as Handlers } from "./rpc";
import { type TaskChoice, type TaskPlan, type TaskRef } from "../src/core/tasks";
import { queries } from "../src/ui/data/queries";
import { TaskPicker } from "../src/ui/tasks/task-picker";
import { TaskPlanEditor, TaskPlanSummary } from "../src/ui/tasks/task-plan";
import { embeddedComposer, projectId } from "./fixtures";

const tracker = { id: "tracker_demo", prefix: "DEMO", name: "Demo tasks" };
const secondTracker = { id: "tracker_other", prefix: "OTHER", name: "Other tasks" };

function task(id: number, title: string): TaskChoice {
  return { id: String(id), key: `DEMO-${id}`, title, status: "todo" };
}

function EditorFixture(props: ComponentProps<typeof TaskPlanEditor>) {
  const [value, setValue] = useState(props.value);
  return (
    <>
      <TaskPlanEditor
        {...props}
        value={value}
        onChange={(plan) => {
          setValue(plan);
          props.onChange(plan);
        }}
      />
      {value && <TaskPlanSummary plan={value} projectId={props.projectId} />}
    </>
  );
}

afterEach(() => {
  cleanup();
  queries.clear();
});

function typeInto(field: HTMLElement, text: string) {
  field.focus();
  field.replaceChildren(document.createTextNode(text));
  fireEvent.input(field);
}

function renderEditor(rpc: Partial<Handlers>, props: Partial<ComponentProps<typeof TaskPlanEditor>> = {}) {
  const onChange = vi.fn<(plan: TaskPlan | null) => void>();
  const slot = renderSlot<ComponentProps<typeof TaskPlanEditor>, typeof managementContract>(
    { component: EditorFixture },
    {
      projectId,
      type: "github.issue",
      value: null,
      onChange,

      disabled: false,
      ...props,
    },
    { composer: embeddedComposer, experimental_rpcContract: managementContract, rpc: managementHandlers(rpc) },
  );
  return { slot, onChange, section: within(slot.getByRole("group", { name: "Then" })) };
}

it("keeps task edits when switching the Then action to recording and back", async () => {
  const { slot, onChange, section } = renderEditor({
    "tasks.projects": () => [tracker, secondTracker],
    "tasks.search": () => ({ items: [task(3, "Existing task")], nextCursor: null }),
  });
  const action = section.getByRole("combobox", { name: "Action" });
  expect(action).toHaveProperty("value", "record");
  expect(slot.inspection.rpcCalls).toEqual([]);

  fireEvent.change(action, { target: { value: "automatic" } });
  expect(onChange).toHaveBeenLastCalledWith({
    trackerId: "",
    reference: null,
    ...suggestedTask("github.issue"),
    status: "backlog",
    mode: "automatic",
  });
  const trackerPicker = section.getByRole("combobox", { name: "Linked tracker" });
  await section.findByRole("option", { name: "Demo tasks (DEMO)" });
  expect(slot.inspection.rpcCalls).toEqual([{ method: "tasks.projects", input: { projectId } }]);
  expect(trackerPicker).toHaveProperty("value", "");
  fireEvent.change(trackerPicker, { target: { value: tracker.id } });
  typeInto(section.getByRole("textbox", { name: "Task title" }), "Follow up");
  await slot.behavior.setComposerText("Check logs");
  fireEvent.change(section.getByRole("combobox", { name: "Initial task status" }), { target: { value: "todo" } });

  expect(section.getByText(/Each match creates a task/)).toBeDefined();
  expect(onChange).toHaveBeenLastCalledWith({
    trackerId: tracker.id,
    reference: null,
    title: "Follow up",
    instructions: "Check logs",
    status: "todo",
    mode: "automatic",
  });
  const summary = within(
    slot.getByText("Follow up", { selector: "strong" }).closest(".trg-task-summary") ?? slot.container,
  );
  expect(summary.getByText("Initial status To do")).toBeDefined();
  expect(summary.getByText("Automatically on future matches")).toBeDefined();

  fireEvent.click(section.getByRole("button", { name: "Add reference" }));
  expect(document.activeElement).toBe(section.getByRole("searchbox", { name: "Search tasks by key or title" }));
  fireEvent.click(await section.findByRole("button", { name: "DEMO-3 Existing task" }));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ reference: { id: "3", key: "DEMO-3" } }));
  expect(slot.getByText("Follow up", { selector: "strong" }).parentElement?.textContent).toContain("References DEMO-3");

  fireEvent.change(trackerPicker, { target: { value: secondTracker.id } });
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ trackerId: secondTracker.id, reference: null }));
  expect(section.getByRole("button", { name: "Add reference" })).toBeDefined();

  fireEvent.change(action, { target: { value: "record" } });
  expect(onChange).toHaveBeenLastCalledWith(null);
  expect(section.queryByRole("textbox", { name: "Task title" })).toBeNull();
  fireEvent.change(action, { target: { value: "automatic" } });
  expect(onChange).toHaveBeenLastCalledWith({
    trackerId: secondTracker.id,
    reference: null,
    title: "Follow up",
    instructions: "Check logs",
    status: "todo",
    mode: "automatic",
  });
  expect(slot.inspection.sdkCalls).toEqual([]);
});

it("selects the only linked tracker for a blank plan and clears project choices when the project changes", async () => {
  const { slot, onChange } = renderEditor(
    {
      "tasks.projects": () => [tracker],
      "tasks.search": () => ({ items: [], nextCursor: null }),
    },
    {
      value: { trackerId: "", reference: null, title: "T", instructions: "", status: "backlog", mode: "review" },
    },
  );
  await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ trackerId: tracker.id })));
  expect(slot.getByRole("combobox", { name: "Linked tracker" })).toHaveProperty("value", tracker.id);
  onChange.mockClear();
  slot.lifecycle.rerender(
    <EditorFixture
      projectId="proj_other"
      type="github.issue"
      onChange={onChange}
      value={{
        trackerId: tracker.id,
        reference: { id: "1", key: "DEMO-1" },
        title: "T",
        instructions: "",
        status: "backlog",
        mode: "review",
      }}

      disabled={false}
    />,
  );
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ trackerId: "", reference: null, title: "T" }));
});

it("keeps a saved tracker that is no longer linked instead of replacing it", async () => {
  const saved = {
    trackerId: "tracker_gone",
    reference: { id: "1", key: "GONE-1" },
    title: "T",
    instructions: "",
    status: "backlog",
    mode: "review",
  } as const;
  const { slot, onChange } = renderEditor(
    {
      "tasks.projects": () => [tracker],
      "tasks.search": () => ({ items: [], nextCursor: null }),
    },
    { value: saved },
  );
  await slot.findByRole("alert");
  expect(slot.getByRole("alert").textContent).toContain("no longer linked");
  const picker = slot.getByRole("combobox", { name: "Linked tracker" });
  expect(picker).toHaveProperty("value", "tracker_gone");
  expect(within(picker).getByRole("option", { name: "Tracker is no longer linked" })).toBeDefined();
  expect(slot.getByRole("button", { name: "Change task reference" })).toHaveProperty("disabled", true);
  expect(onChange).not.toHaveBeenCalled();
});

it("inserts variables for the event type into the field that last had focus", () => {
  const { section, onChange } = renderEditor(
    {
      "tasks.projects": () => [tracker, secondTracker],
      "tasks.search": () => ({ items: [], nextCursor: null }),
    },
    {
      example: resolveOutputs(
        { id: "trg_test", name: "Triage", revision: 1 },
        {
          id: "evt_test",
          subject: "12",
          type: "github.issue",
          occurredAt: "2026-05-10T00:00:00Z",
          data: { repositoryId: "61", authorId: "12", issueNumber: 42, action: "opened" },
        },
      ),
      value: {
        trackerId: tracker.id,
        reference: null,
        title: "Fix ",
        instructions: "",
        status: "backlog",
        mode: "review",
      },
    },
  );
  const title = section.getByRole("textbox", { name: "Task title" });
  title.focus();
  fireEvent.focus(title);
  const text = title.firstChild;
  if (!text) throw new Error("missing title text");
  const range = document.createRange();
  range.setStart(text, 4);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
  fireEvent.blur(title);

  const toggle = section.getByRole("button", { name: "Insert variable" });
  expect(section.getByText("Inserts into task title")).toBeDefined();
  fireEvent.click(toggle);
  const search = section.getByRole("combobox", { name: "Search variables to insert into task title" });
  const keys = section.getAllByRole("option").map((option) => option.querySelector("code")?.textContent);
  expect(keys).toEqual(expect.arrayContaining(["{{issue}}", "{{issue.number}}", "{{trigger.name}}"]));
  // Objects are options in a grouped listbox; Left collapses the active one.
  const listbox = section.getByRole("listbox", { name: "Variables" });
  expect(within(listbox).getAllByRole("group").length).toBeGreaterThan(1);
  const issue = section
    .getAllByRole("option")
    .find((option) => option.querySelector("code")?.textContent === "{{issue}}");
  if (!issue) throw new Error("missing issue option");
  expect(document.getElementById(issue.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/^Expanded/);
  fireEvent.mouseMove(issue);
  fireEvent.keyDown(search, { key: "ArrowLeft" });
  expect(section.queryByText("{{issue.repository.id}}")).toBeNull();
  expect(document.getElementById(issue.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/^Collapsed/);
  fireEvent.change(search, { target: { value: "repository id" } });
  expect(within(section.getByRole("listbox")).getByRole("option").title).toContain("Example: 61");
  fireEvent.change(search, { target: { value: "issue number" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "Fix {{issue.number}}", instructions: "" }),
  );
  expect(title.querySelector("[data-variable='issue.number']")?.getAttribute("title")).toContain("Number\nExample: 42");
  expect(title.querySelector("[data-variable='issue.number']")?.textContent).toBe("Issue number");

  const description = section.getByRole("group", { name: "Task description" });
  description.focus();
  fireEvent.focus(description);
  expect(section.getByText("Inserts into task description")).toBeDefined();
  const details = section.getByRole("checkbox", { name: "Include event details in task description" });
  expect(details).toHaveProperty("checked", false);
  fireEvent.click(details);
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ includeEventDetails: true }));
});

it("debounces scoped search, loads the next cursor on demand, and preserves Tasks ordering across pages", async () => {
  const onChange = vi.fn<(value: TaskRef | null) => void>();
  const rpc = managementHandlers({
    "tasks.projects": () => [],
    "tasks.search": ({ search, cursor }) => {
      if (search !== "fix") return { items: [], nextCursor: null };
      if (cursor) return { items: [task(1, "First fix"), task(2, "Another fix")], nextCursor: null };
      return { items: [task(10, "Last fix"), task(2, "Another fix")], nextCursor: "next" };
    },
  });
  const slot = renderSlot<ComponentProps<typeof TaskPicker>, typeof managementContract>(
    { component: TaskPicker },
    { projectId, trackerId: tracker.id, value: null, onChange, disabled: false },
    { experimental_rpcContract: managementContract, rpc: managementHandlers(rpc) },
  );
  expect(slot.inspection.rpcCalls).toEqual([]);
  fireEvent.click(slot.getByRole("button", { name: "Find a task" }));
  await slot.findByText("No matching tasks.");
  const searchbox = slot.getByRole("searchbox", { name: "Search tasks by key or title" });
  expect(document.activeElement).toBe(searchbox);
  for (const value of ["f", "fi", " fix "]) fireEvent.change(searchbox, { target: { value } });
  expect(slot.inspection.rpcCalls).toHaveLength(1);
  await slot.findByRole("button", { name: "DEMO-10 Last fix" });
  const results = within(slot.getByRole("list", { name: "Matching tasks" }));
  expect(results.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "DEMO-10Last fix",
    "DEMO-2Another fix",
  ]);
  fireEvent.click(slot.getByRole("button", { name: "Load more tasks" }));
  const first = await results.findByRole("button", { name: "DEMO-1 First fix" });
  expect(results.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "DEMO-10Last fix",
    "DEMO-2Another fix",
    "DEMO-1First fix",
  ]);
  expect(slot.inspection.rpcCalls).toEqual([
    { method: "tasks.search", input: { projectId, trackerId: tracker.id, search: "" } },
    { method: "tasks.search", input: { projectId, trackerId: tracker.id, search: "fix" } },
    { method: "tasks.search", input: { projectId, trackerId: tracker.id, search: "fix", cursor: "next" } },
  ]);
  fireEvent.click(first);
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ id: "1", key: "DEMO-1" });
  expect(document.activeElement).toBe(slot.getByRole("button", { name: "Find a task" }));
});

it("clears an existing reference, closes on Escape, and resets search when the scope changes", async () => {
  const onChange = vi.fn<(value: TaskRef | null) => void>();
  const props = { projectId, trackerId: tracker.id, value: { id: "1", key: "DEMO-1" }, onChange, disabled: false };
  const slot = renderSlot<ComponentProps<typeof TaskPicker>, typeof managementContract>(
    { component: TaskPicker },
    props,
    {
      experimental_rpcContract: managementContract,
      rpc: managementHandlers({ "tasks.projects": () => [], "tasks.search": () => ({ items: [], nextCursor: null }) }),
    },
  );
  fireEvent.click(slot.getByRole("button", { name: "Clear reference" }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
  const change = slot.getByRole("button", { name: "Change task reference" });
  fireEvent.click(change);
  fireEvent.keyDown(slot.getByRole("searchbox"), { key: "Escape" });
  expect(slot.queryByRole("searchbox")).toBeNull();
  expect(document.activeElement).toBe(change);

  fireEvent.click(change);
  await slot.findByText("No matching tasks.");
  const scopedReads = slot.inspection.rpcCalls.length;
  slot.lifecycle.rerender(<TaskPicker {...props} projectId="proj_other" value={null} />);
  expect(slot.queryByRole("searchbox")).toBeNull();
  expect(slot.inspection.rpcCalls).toHaveLength(scopedReads);

  fireEvent.click(slot.getByRole("button", { name: "Find a task" }));
  await slot.findByText("No matching tasks.");
  expect(slot.inspection.rpcCalls.at(-1)).toEqual({
    method: "tasks.search",
    input: { projectId: "proj_other", trackerId: tracker.id, search: "" },
  });
});

it("removes agent assignment for review and never restores it implicitly", () => {
  const { onChange, section } = renderEditor(
    { "tasks.projects": () => [tracker], "tasks.presets": () => [] },
    {
      value: {
        trackerId: tracker.id,
        reference: null,
        title: "Issue",
        instructions: "Review",
        status: "todo",
        mode: "automatic",
        agent: { id: "agent", fingerprint: "fingerprint" },
      },
    },
  );
  const action = section.getByRole("combobox", { name: "Action" });
  fireEvent.change(action, { target: { value: "review" } });
  expect(onChange).toHaveBeenLastCalledWith({
    trackerId: tracker.id,
    reference: null,
    title: "Issue",
    instructions: "Review",
    status: "todo",
    mode: "review",
  });
  expect(section.queryByLabelText("Assignment")).toBeNull();
  fireEvent.change(action, { target: { value: "automatic" } });
  expect(section.getByLabelText("Assignment")).toHaveProperty("value", "none");
});

it("completes only this event’s variables in the BB task composer without sending a message", async () => {
  const { slot, section, onChange } = renderEditor(
    { "tasks.projects": () => [tracker] },
    {
      type: "sentry.issue",
      value: {
        trackerId: tracker.id,
        reference: null,
        title: "Review",
        instructions: "Check  today",
        status: "todo",
        mode: "review",
      },
    },
  );
  const group = section.getByRole("group", { name: "Task description" });
  const input = within(group).getByRole("textbox");
  await section.findByRole("option", { name: "Demo tasks (DEMO)" });
  expect(slot.inspection.composer.draft.text).toBe("Check  today");
  await slot.behavior.setComposerText("Check {{ today");
  const menu = within(section.getByRole("listbox", { name: "Task variables" }));
  expect(menu.getByText("{{issue.id}}")).toBeDefined();
  expect(menu.getByText("{{trigger.name}}")).toBeDefined();
  expect(menu.queryByText("{{issue.number}}")).toBeNull();
  expect(menu.queryByText("{{thread.id}}")).toBeNull();
  await slot.behavior.setComposerText("Check {{issue.i today");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(slot.inspection.composer.draft.text).toBe("Check {{issue.id}} today");
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ instructions: "Check {{issue.id}} today" }));
  expect(within(group).getByText("Sentry issue ID")).toBeDefined();
  expect(section.queryByRole("listbox", { name: "Task variables" })).toBeNull();
  await slot.behavior.setComposerText("{{issue.");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(section.queryByRole("listbox", { name: "Task variables" })).toBeNull();
  await slot.behavior.setComposerText("Review ");
  fireEvent.focus(input);
  fireEvent.click(section.getByRole("button", { name: "Insert variable" }));
  fireEvent.click(within(section.getByRole("listbox", { name: "Variables" })).getByText("{{issue.id}}"));
  expect(slot.inspection.composer.draft.text).toBe("Review {{issue.id}}");
  // The SDK's test textarea drives submit independently of the draft behavior driver.
  fireEvent.change(input, { target: { value: "Apply {{issue.id}}" } });
  fireEvent.click(within(group).getByRole("button", { name: "Apply description" }));
  expect(slot.inspection.composer.draft.text).toBe("Apply {{issue.id}}");
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ instructions: "Apply {{issue.id}}" }));
  expect(slot.inspection.sdkCalls).toEqual([]);
});

it("never writes to a thread composer when the task editor is mounted", async () => {
  const { slot, section } = renderEditor({ "tasks.projects": () => [tracker] });
  await slot.behavior.setComposerScope({ kind: "thread", threadId: "thr_demo", projectId, environmentId: null });
  await slot.behavior.setComposerText("Unrelated chat draft {{");
  fireEvent.change(section.getByRole("combobox", { name: "Action" }), { target: { value: "review" } });
  await section.findByRole("option", { name: "Demo tasks (DEMO)" });
  expect(slot.inspection.composer.draft.text).toBe("Unrelated chat draft {{");
  expect(section.queryByRole("listbox", { name: "Task variables" })).toBeNull();
});
