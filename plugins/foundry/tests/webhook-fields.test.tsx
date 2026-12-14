// @vitest-environment happy-dom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, within } from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { managementContract } from "../src/management-contract";
import { managementHandlers, type ManagementHandlers as Handlers } from "./rpc";
import { queries } from "../src/ui/data/queries";
import { ResourceFields } from "../src/ui/webhooks/resource-fields";
import { WebhookFilters } from "../src/ui/webhooks/webhook-filters";
import { projectId } from "./fixtures";

type Props = ComponentProps<typeof ResourceFields>;
const installationId = "00000000-0000-4000-8000-000000000001";
const unexpected = () => {
  throw new Error("Unexpected call");
};

afterEach(() => {
  cleanup();
  queries.clear();
});

function Fixture(props: Props) {
  const [values, setValues] = useState(props.values);
  const onChange = (next: Record<string, string>) => {
    setValues(next);
    props.onChange(next);
  };
  return (
    <>
      <ResourceFields {...props} values={values} onChange={onChange} />
      <WebhookFilters {...props} values={values} onChange={onChange} />
    </>
  );
}

function mount(
  props: Partial<Props> & Pick<Props, "type">,
  rpc: Handlers["resources.list"],
  more: Partial<Handlers> = {},
) {
  const onChange = vi.fn<(values: Record<string, string>) => void>();
  const slot = renderSlot<Props, typeof managementContract>(
    { component: Fixture },
    { values: {}, invalid: new Set(), disabled: false, projectId, onChange, ...props },
    {
      experimental_rpcContract: managementContract,
      rpc: managementHandlers({
        "resources.list": rpc,
        "resources.save": unexpected,
        "resources.remove": unexpected,
        "discovery.get": () => ({ githubRepository: null }),
        ...more,
      }),
    },
  );
  return { slot, onChange };
}

function paste(input: HTMLElement, text: string) {
  return fireEvent.paste(input, {
    clipboardData: { getData: (format: string) => (format === "text/plain" ? text : "") },
  });
}

function input(element: HTMLElement) {
  if (!(element instanceof HTMLInputElement)) throw new Error("Expected an input");
  return element;
}

const github = () => ({
  items: [
    { id: "res_1", label: "api-bugs", config: { repositoryId: "42" } },
    { label: "web-bugs", config: { repositoryId: "7" } },
  ],
});

it("searches saved GitHub repositories, adds the author condition on request and requires an action", async () => {
  const { slot, onChange } = mount({ type: "github.issue" }, github);
  // Resource entry and event filters are separate groups; these checks span both.
  const group = within(document.body);
  const repository = input(await group.findByRole("combobox", { name: "Repository" }));
  await vi.waitFor(() => expect(repository.placeholder).toBe("Search saved repositories"));
  fireEvent.click(repository);
  const list = within(group.getByRole("listbox", { name: "Saved repositories" }));
  expect(list.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "api-bugs42",
    "web-bugs7 (used by a trigger)",
    "Enter IDs manuallyFor a repository that is not listed",
  ]);
  fireEvent.change(repository, { target: { value: "web" } });
  fireEvent.click(list.getByRole("option", { name: /web-bugs/ }));
  expect(onChange).toHaveBeenLastCalledWith({ repositoryId: "7" });
  expect(repository.value).toBe("web-bugs");
  expect(group.queryByRole("textbox", { name: "Repository ID" })).toBeNull();
  expect(slot.inspection.rpcCalls).toEqual(
    expect.arrayContaining([
      { method: "resources.list", input: { projectId, type: "github.issue" } },
      { method: "discovery.get", input: { projectId } },
    ]),
  );
  expect(slot.inspection.rpcCalls).toHaveLength(2);

  expect(group.queryByRole("textbox", { name: "Issue author ID" })).toBeNull();
  fireEvent.click(group.getByRole("button", { name: /Add condition/ }));
  const author = group.getByRole("textbox", { name: "Issue author ID" });
  expect(paste(author, "https://avatars.githubusercontent.com/u/555?v=4")).toBe(false);
  expect(onChange).toHaveBeenLastCalledWith({ repositoryId: "7", authorId: "555" });
  fireEvent.click(group.getByRole("button", { name: "Remove condition: Issue author ID" }));
  expect(onChange).toHaveBeenLastCalledWith({ repositoryId: "7", authorId: "" });
  expect(group.queryByRole("textbox", { name: "Issue author ID" })).toBeNull();

  const action = group.getByRole<HTMLSelectElement>("combobox", { name: "Issue action" });
  expect(action.required).toBe(true);
  fireEvent.change(action, { target: { value: "triaged" } });
  expect(onChange).toHaveBeenLastCalledWith({ repositoryId: "7", authorId: "", action: "triaged" });
  expect(group.getByText(/does not contact GitHub/).closest<HTMLElement>(".trg-disclosure")).not.toBeNull();
  expect(slot.inspection.sdkCalls).toEqual([]);
});

it("uses the owner and repository in a GitHub link to search locally before selection", async () => {
  const { slot, onChange } = mount({ type: "github.issue" }, () => ({
    items: [{ id: "res_1", label: "bb/example", config: { repositoryId: "42" } }],
  }));
  const repository = input(await slot.findByRole("combobox", { name: "Repository" }));
  await vi.waitFor(() => expect(repository.placeholder).toBe("Search saved repositories"));
  fireEvent.change(repository, { target: { value: "https://github.com/bb/example/issues/123?foo=bar" } });
  expect(repository.value).toBe("bb/example");
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(slot.getByRole("option", { name: /bb\/example/ }));
  expect(onChange).toHaveBeenLastCalledWith({ repositoryId: "42" });
  expect(slot.inspection.rpcCalls.filter(({ method }) => method === "resources.list")).toHaveLength(1);
});

it("accepts a new repository ID or link typed into the picker", async () => {
  const { slot, onChange } = mount({ type: "github.issue" }, github);
  const repository = input(await slot.findByRole("combobox", { name: "Repository" }));
  await vi.waitFor(() => expect(repository.placeholder).toBe("Search saved repositories"));
  fireEvent.change(repository, { target: { value: "https://api.github.com/repositories/123456" } });
  fireEvent.click(slot.getByRole("option", { name: /Use Repository ID 123456/ }));
  expect(onChange).toHaveBeenLastCalledWith({ repositoryId: "123456" });
  expect(input(slot.getByRole("textbox", { name: "Repository ID" })).value).toBe("123456");
  fireEvent.change(repository, { target: { value: "abc" } });
  expect(slot.queryByRole("option", { name: /Use Repository ID/ })).toBeNull();
});

it("suggests the only saved resource without applying it, and never for existing IDs", async () => {
  const one = () => ({ items: [{ id: "res_1", label: "api-bugs", config: { repositoryId: "42" } }] });
  const { slot, onChange } = mount({ type: "github.issue", values: { action: "opened" } }, one);
  const note = await slot.findByRole("note");
  expect(note.textContent).toContain("api-bugs");
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(within(note).getByRole("button", { name: "Use repository" }));
  expect(onChange).toHaveBeenLastCalledWith({ action: "opened", repositoryId: "42" });
  expect(slot.queryByRole("note")).toBeNull();
  cleanup();
  queries.clear();

  const editing = mount({ type: "github.issue", values: { repositoryId: "9", action: "opened" } }, one);
  expect(input(await editing.slot.findByRole("textbox", { name: "Repository ID" })).value).toBe("9");
  await vi.waitFor(() =>
    expect(input(editing.slot.getByRole("combobox", { name: "Repository" })).value).toBe("Enter IDs manually"),
  );
  expect(editing.slot.queryByRole("note")).toBeNull();
  expect(editing.onChange).not.toHaveBeenCalled();
});

it("enters IDs directly when nothing is saved and keeps only IDs from pasted GitHub links", async () => {
  const { onChange } = mount({ type: "github.issue" }, () => ({ items: [] }));
  const group = within(document.body);
  const repositoryId = await group.findByRole("textbox", { name: "Repository ID" });
  expect(group.queryByRole("combobox", { name: "Repository" })).toBeNull();
  expect(paste(repositoryId, "https://api.github.com/repositories/123456")).toBe(false);
  expect(onChange).toHaveBeenLastCalledWith({ repositoryId: "123456" });
  expect(paste(repositoryId, "987")).toBe(true);
});

it("switches a saved Sentry project to manual IDs and extracts pasted metadata", async () => {
  const { onChange } = mount(
    { type: "sentry.issue", values: { installationId, sentryProjectId: "9", action: "created" } },
    () => ({
      items: [{ id: "res_s", label: "backend", config: { installationId, sentryProjectId: "9" } }],
    }),
  );
  const group = within(document.body);
  const project = input(group.getByRole("combobox", { name: "Sentry project" }));
  await vi.waitFor(() => expect(project.value).toBe("backend"));
  expect(group.queryByRole("note")).toBeNull();
  expect(group.getByRole<HTMLSelectElement>("combobox", { name: "Issue action" }).value).toBe("created");
  expect(group.queryByRole("button", { name: /Add condition/ })).toBeNull();

  fireEvent.click(project);
  fireEvent.change(project, { target: { value: "000000" } });
  expect(group.queryByRole("option", { name: /^Use/ })).toBeNull();
  fireEvent.change(project, { target: { value: "manual" } });
  fireEvent.click(group.getByRole("option", { name: /Enter IDs manually/ }));
  const sentryProject = input(group.getByRole("textbox", { name: "Sentry project ID" }));
  expect(sentryProject.value).toBe("9");
  expect(paste(sentryProject, "https://acme.sentry.io/issues/?project=4512&query=is%3Aunresolved")).toBe(false);
  expect(onChange).toHaveBeenLastCalledWith({ installationId, sentryProjectId: "4512", action: "created" });
  const installation = group.getByRole("textbox", { name: "Installation UUID" });
  expect(paste(installation, `uuid: ${installationId.toUpperCase()} `)).toBe(false);
  expect(onChange).toHaveBeenLastCalledWith({ installationId, sentryProjectId: "4512", action: "created" });
});

it("shows unknown IDs as manual entry and marks invalid fields accessibly", async () => {
  const { slot } = mount(
    {
      type: "sentry.issue",
      values: { installationId: "bad", sentryProjectId: "x" },
      invalid: new Set(["installationId", "sentryProjectId", "action"]),
    },
    () => ({ items: [{ label: "backend", config: { installationId, sentryProjectId: "9" } }] }),
  );
  await vi.waitFor(() =>
    expect(input(slot.getByRole("combobox", { name: "Sentry project" })).value).toBe("Enter IDs manually"),
  );
  const installation = slot.getByRole("textbox", { name: "Installation UUID" });
  expect(installation.getAttribute("aria-invalid")).toBe("true");
  expect(slot.getByRole("textbox", { description: "Enter the integration installation UUID." })).toBe(installation);
  expect(
    slot.getByRole("textbox", { description: "Enter a numeric Sentry project ID." }).getAttribute("aria-invalid"),
  ).toBe("true");
  expect(slot.getByRole("combobox", { description: "Select an action." })).toBe(
    slot.getByRole("combobox", { name: "Issue action" }),
  );
});

it("shows an invalid author condition even before it is added", async () => {
  const { slot } = mount(
    { type: "github.issue", values: { repositoryId: "42", authorId: "x" }, invalid: new Set(["authorId"]) },
    github,
  );
  const author = await slot.findByRole("textbox", { name: "Issue author ID" });
  expect(author.getAttribute("aria-invalid")).toBe("true");
  expect(slot.queryByRole("button", { name: /Add condition/ })).toBeNull();
});

it("falls back to manual entry when discovery fails and disables the group", async () => {
  const { slot } = mount({ type: "github.issue", disabled: true }, () => {
    throw new Error("boom");
  });
  expect(await slot.findByRole("alert")).toBeDefined();
  expect(slot.getByRole("textbox", { name: "Repository ID" })).toBeDefined();
  expect(slot.queryByRole("combobox", { name: "Repository" })).toBeNull();
  expect(slot.getByRole("group", { name: "GitHub issue filters" })).toHaveProperty("disabled", true);
});

it("offers the saved ID for the project's git remote and applies it only on request", async () => {
  const { slot, onChange } = mount(
    { type: "github.issue", values: { action: "opened" } },
    () => ({
      items: [
        { id: "res_1", label: "Get-BB/Example", config: { repositoryId: "42" } },
        { label: "old", config: { repositoryId: "7" } },
      ],
    }),
    { "discovery.get": () => ({ githubRepository: "get-bb/example" }) },
  );
  const note = await slot.findByRole("note", { name: "Project repository" });
  expect(note.textContent).toContain("get-bb/example");
  expect(note.textContent).toContain("42");
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(within(note).getByRole("button", { name: "Use repository" }));
  expect(onChange).toHaveBeenLastCalledWith({ action: "opened", repositoryId: "42" });
  expect(slot.queryByRole("note")).toBeNull();
  expect(slot.inspection.sdkCalls).toEqual([]);
});

it("guides first-time setup for an unsaved remote with a copyable lookup and an explicit save", async () => {
  const save = vi.fn<Handlers["resources.save"]>(() => ({ id: "res_new" }));
  const { slot, onChange } = mount(
    { type: "github.issue" },
    () => ({ items: [{ id: "res_1", label: "other", config: { repositoryId: "1" } }] }),
    { "discovery.get": () => ({ githubRepository: "get-bb/example" }), "resources.save": save },
  );
  const guide = await slot.findByRole("note", { name: "Project repository" });
  expect(guide.textContent).toContain("gh api repos/get-bb/example --jq .id");
  expect(slot.queryByRole("note", { name: "Save repository" })).toBeNull();
  fireEvent.click(within(guide).getByRole("button", { name: "Copy lookup command" }));
  await vi.waitFor(() =>
    expect(slot.inspection.experimental_clipboardWrites).toEqual([
      expect.objectContaining({ text: "gh api repos/get-bb/example --jq .id" }),
    ]),
  );

  fireEvent.click(within(guide).getByRole("button", { name: "Enter its ID" }));
  fireEvent.change(slot.getByRole("textbox", { name: "Repository ID" }), { target: { value: "99" } });
  expect(onChange).toHaveBeenLastCalledWith({ repositoryId: "99" });
  const offer = slot.getByRole("note", { name: "Save repository" });
  expect(offer.textContent).toContain("get-bb/example");
  fireEvent.click(within(offer).getByRole("button", { name: "Save repository" }));
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]?.[0]).toEqual({
    projectId,
    type: "github.issue",
    label: "get-bb/example",
    config: { repositoryId: "99" },
  });
});

it("hides discovery when the remote is unknown or discovery fails", async () => {
  const { slot } = mount({ type: "github.issue" }, () => ({ items: [] }), {
    "discovery.get": () => {
      throw new Error("boom");
    },
  });
  expect(await slot.findByRole("textbox", { name: "Repository ID" })).toBeDefined();
  await vi.waitFor(() => expect(slot.inspection.rpcCalls.some(({ method }) => method === "discovery.get")).toBe(true));
  expect(slot.queryByRole("note")).toBeNull();
  expect(slot.queryByRole("alert")).toBeNull();
});

it("does not ask for discovery on Sentry forms", async () => {
  const { slot } = mount({ type: "sentry.issue" }, () => ({ items: [] }));
  await slot.findByRole("textbox", { name: "Sentry project ID" });
  expect(slot.inspection.rpcCalls.map(({ method }) => method)).toEqual(["resources.list"]);
});
