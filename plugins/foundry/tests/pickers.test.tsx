// @vitest-environment happy-dom
import { renderSlot, type RenderSlotOptions } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, within } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { ProjectSelect } from "../src/ui/shared/project-select";
import { ProviderName, ProviderSelect } from "../src/ui/triggers/provider-select";

afterEach(cleanup);

function asInput(element: HTMLElement) {
  if (!(element instanceof HTMLInputElement)) throw new Error("Expected an input");
  return element;
}

type Providers = NonNullable<RenderSlotOptions["providers"]>;
import { provider } from "./provider";
const ready: Providers = {
  status: "ready",
  providers: [provider("codex", "Codex"), provider("claude-code", "Claude Code", false)],
};

function useControlled({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [current, setCurrent] = useState(value);
  return {
    value: current,
    onChange: (next: string) => {
      setCurrent(next);
      onChange(next);
    },
  };
}
function ControlledProvider(props: ComponentProps<typeof ProviderSelect>) {
  return (
    <>
      <label htmlFor="provider">Provider</label>
      <ProviderSelect {...props} {...useControlled(props)} />
    </>
  );
}
function ControlledProject(props: ComponentProps<typeof ProjectSelect>) {
  return <ProjectSelect {...props} {...useControlled(props)} />;
}

function mountProvider(
  value: string,
  providers: Providers = ready,
  extra: Partial<ComponentProps<typeof ProviderSelect>> = {},
) {
  const onChange = vi.fn<(value: string) => void>();
  const slot = renderSlot<ComponentProps<typeof ProviderSelect>>(
    { component: ControlledProvider },
    { id: "provider", value, onChange, ...extra },
    { providers },
  );
  return { slot, onChange, input: asInput(slot.getByRole("combobox", { name: "Provider" })) };
}

it("shows real provider names, filters by name or id and commits with the keyboard", () => {
  const { slot, onChange, input } = mountProvider("codex");
  expect(input.value).toBe("Codex");
  expect(input.getAttribute("aria-expanded")).toBe("false");

  fireEvent.keyDown(input, { key: "ArrowDown" });
  const list = within(slot.getByRole("listbox", { name: "Providers" }));
  expect(list.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Any provider",
    "Codexcodex",
    "Claude Codeclaude-code (unavailable)",
  ]);
  expect(list.getByRole("option", { selected: true }).id).toBe(input.getAttribute("aria-activedescendant"));
  expect(slot.container.querySelector("[data-provider-id='claude-code']")).not.toBeNull();

  fireEvent.change(input, { target: { value: "claude-c" } });
  expect(list.getAllByRole("option").map((option) => option.textContent?.split("claude")[0])).toEqual([
    "Claude Code",
    "Use “",
  ]);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onChange).toHaveBeenLastCalledWith("claude-code");
  expect(input.value).toBe("Claude Code");
  expect(slot.queryByRole("listbox")).toBeNull();
});

it("accepts a custom provider id and clears to any provider", () => {
  const { slot, onChange, input } = mountProvider("");
  expect(input.placeholder).toBe("Any provider");
  fireEvent.change(input, { target: { value: "acme-agent" } });
  fireEvent.click(slot.getByRole("option", { name: /Use “acme-agent”/ }));
  expect(onChange).toHaveBeenLastCalledWith("acme-agent");
  expect(input.value).toBe("acme-agent");

  fireEvent.click(input);
  fireEvent.click(slot.getByRole("option", { name: "Any provider" }));
  expect(onChange).toHaveBeenLastCalledWith("");
});

it("preserves an unavailable saved id and reports loading or failure", () => {
  const missing = mountProvider("retired", ready, { invalid: true });
  expect(missing.input.value).toBe("retired");
  expect(missing.input.getAttribute("aria-invalid")).toBe("true");
  fireEvent.keyDown(missing.input, { key: "ArrowDown" });
  expect(missing.slot.getByRole("option", { selected: true }).textContent).toBe("retiredNot installed");
  fireEvent.keyDown(missing.input, { key: "Escape" });
  expect(missing.slot.queryByRole("listbox")).toBeNull();
  expect(missing.onChange).not.toHaveBeenCalled();
  cleanup();

  const loading = mountProvider("codex", { status: "loading", providers: [] });
  fireEvent.click(loading.input);
  expect(loading.slot.getByRole("status").textContent).toBe("Loading providers…");
  expect(loading.input.value).toBe("codex");
  cleanup();

  const failed = mountProvider("", { status: "error", providers: [] });
  fireEvent.change(failed.input, { target: { value: "codex" } });
  expect(failed.slot.getByRole("status").textContent).toMatch(/Could not load providers/);
  fireEvent.keyDown(failed.input, { key: "ArrowDown" });
  fireEvent.keyDown(failed.input, { key: "Enter" });
  expect(failed.onChange).toHaveBeenLastCalledWith("codex");
});

it("does not open while disabled", () => {
  const { slot, input } = mountProvider("codex", ready, { disabled: true });
  expect(input.disabled).toBe(true);
  fireEvent.click(input);
  expect(slot.queryByRole("listbox")).toBeNull();
});

it("renders an inline provider name with its icon", () => {
  const slot = renderSlot<{ ids: string[] }>(
    {
      component: ({ ids }) => (
        <ul>
          {ids.map((id) => (
            <li key={id}>
              <ProviderName id={id} />
            </li>
          ))}
        </ul>
      ),
    },
    { ids: ["codex", "retired", ""] },
    { providers: ready },
  );
  expect(slot.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Codex", "retired", "Any provider"]);
  expect(slot.container.querySelector("[data-provider-id='retired']")).not.toBeNull();
});

const projects = [
  { id: "proj_one", name: "Alpha" },
  { id: "proj_two", name: "Beta" },
];

it("searches projects and keeps the project combobox name", () => {
  const onChange = vi.fn<(value: string) => void>();
  const slot = renderSlot<ComponentProps<typeof ProjectSelect>>(
    { component: ControlledProject },
    { projects, value: "", onChange, label: "Project" },
  );
  const input = asInput(slot.getByRole("combobox", { name: "Project" }));
  expect(input.placeholder).toBe("Select a project");
  fireEvent.change(input, { target: { value: "bet" } });
  expect(slot.getAllByRole("option").map((option) => option.textContent)).toEqual(["Beta"]);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onChange).toHaveBeenLastCalledWith("proj_two");
  expect(input.value).toBe("Beta");
  expect(input.dataset["value"]).toBe("proj_two");

  fireEvent.change(input, { target: { value: "zzz" } });
  expect(slot.getByText("No matches")).toBeDefined();
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.blur(input);
  expect(input.value).toBe("Beta");
  expect(onChange).toHaveBeenCalledTimes(1);
});

it("offers all projects in filter mode", () => {
  const onChange = vi.fn<(value: string) => void>();
  const slot = renderSlot<ComponentProps<typeof ProjectSelect>>(
    { component: ProjectSelect },
    { projects, value: "proj_one", onChange, filter: true, label: "Filter by project" },
  );
  const input = asInput(slot.getByRole("combobox", { name: "Filter by project" }));
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "ArrowUp" });
  expect(slot.getByRole("option", { name: "All projects" }).dataset["active"]).toBe("true");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onChange).toHaveBeenLastCalledWith("");
});

function LabelledProject(props: ComponentProps<typeof ProjectSelect>) {
  return (
    <label>
      Allowed BB project
      <ProjectSelect {...props} />
    </label>
  );
}

it("takes its accessible name from a visible label unless one is given", () => {
  const slot = renderSlot<ComponentProps<typeof ProjectSelect>>(
    { component: LabelledProject },
    { projects, value: "proj_one", onChange: () => undefined },
  );
  const input = asInput(slot.getByRole("combobox", { name: "Allowed BB project" }));
  expect(input.hasAttribute("aria-label")).toBe(false);
});

it("stays closed after a mouse selection inside a wrapping label", () => {
  const onChange = vi.fn<(value: string) => void>();
  const slot = renderSlot<ComponentProps<typeof ProjectSelect>>(
    { component: LabelledProject },
    { projects, value: "proj_one", onChange },
  );
  const input = asInput(slot.getByRole("combobox", { name: "Allowed BB project" }));
  fireEvent.click(input);
  expect(input.getAttribute("aria-expanded")).toBe("true");
  // A browser forwards an unprevented click on a label's content to its control. happy-dom only
  // does so for a click on the label itself, so forward it here as the browser would.
  if (fireEvent.click(slot.getAllByRole("option").at(-1) ?? input)) fireEvent.click(input);
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(input.getAttribute("aria-expanded")).toBe("false");
  expect(slot.queryByRole("listbox")).toBeNull();
});
