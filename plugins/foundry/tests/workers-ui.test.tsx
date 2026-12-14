// @vitest-environment happy-dom
import { afterEach, expect, it } from "vite-plus/test";
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { selectThread, ThreadOverlay } from "../src/ui/workers/threads";
import { managementContract } from "../src/management-contract";
import { Inputs } from "../src/ui/workers/inputs";
import { fireEvent, render } from "@testing-library/react";
import { defaultRpc, sdk, settings, projectPage, resetPanel, projectId } from "./panel-fixture";
import { commandTarget, completeCommand } from "../src/ui/workers/commands";
import { draftMentions, submittedInstructions } from "../src/ui/workers/instructions";
import type { ManagementHandlers } from "./rpc";
import { definition, templates, type Directory } from "../src/factory/contract";

afterEach(resetPanel);

function workerViews(directory: Directory, handlers: Partial<ManagementHandlers> = {}) {
  const rpc = {
    ...defaultRpc,
    ...handlers,
    "workers.list": () => directory,
    "workers.overview": () => ({
      projects: [
        {
          projectId,
          workers: directory.workers,
          pins: directory.pins,
          linked: directory.linked,
          bindings: directory.bindings,
          latest: directory.latest,
        },
      ],
      recent: [],
    }),
  };
  const page = projectPage("", rpc, projectId);
  async function factory() {
    expect(page.queryByRole("button", { name: "Factory settings" })).toBeNull();
    page.unmount();
    const view = renderSlot<Record<string, never>, typeof managementContract>(
      settings,
      {},
      { sdk, experimental_rpcContract: managementContract, rpc },
    );
    // Without an open project the factory's project is an explicit choice, never the first one.
    const open = await view.findByRole("button", { name: "Factory settings" });
    const project = await view.findByRole("combobox", { name: "Factory project" });
    expect(open).toHaveProperty("disabled", true);
    expect(project).toHaveProperty("value", "");
    fireEvent.change(project, { target: { value: "Demo" } });
    fireEvent.keyDown(project, { key: "Enter" });
    fireEvent.click(open);
    await view.findByRole("dialog", { name: "Factory settings" });
  }
  return { page, factory };
}

it("opens Workers first and protects a new Code Reviewer draft", async () => {
  const page = projectPage(
    "",
    {
      "workers.list": () => ({ workers: [], runs: [], latest: [], bindings: [], pins: [], pending: [], linked: false }),
    },
    projectId,
  );
  fireEvent.click(await page.findByRole("button", { name: "Code Reviewer" }));
  expect(page.getByRole("group", { name: "Instructions" })).toBeDefined();
  expect(page.queryByRole("combobox", { name: "Role" })).toBeNull();
  expect(page.getByText(/Available in every project/)).toBeDefined();
  expect(page.getByRole("textbox", { name: "Description" })).toHaveProperty("value", templates[0]?.description);
  fireEvent.click(page.getByRole("button", { name: "Icon and color" }));
  fireEvent.click(page.getByRole("button", { name: "Rocket" }));
  fireEvent.click(page.getByRole("button", { name: "teal" }));
  expect(page.getByRole("button", { name: "Rocket", pressed: true })).toBeDefined();
  expect(page.getByRole("button", { name: "teal", pressed: true })).toBeDefined();
  expect(page.queryByRole("button", { name: "Execution settings" })).toBeNull();
  expect(page.queryByRole("combobox", { name: "Filter by project" })).toBeNull();
  fireEvent.change(page.getByRole("textbox", { name: "Display name" }), { target: { value: "Changed" } });
  fireEvent.click(page.getByRole("button", { name: "Automations" }));
  expect(await page.findByText("Discard unsaved changes?")).toBeDefined();
});

it("shows worker configuration and factory files without disclosure panes or run metadata strings", async () => {
  const template = templates[1];
  if (!template) throw new Error();
  const worker = { ...template, revision: 2, harness: { type: "codex", model: "example", reasoningLevel: null } };
  const { page, factory } = workerViews(
    {
      workers: [worker],
      runs: [],
      latest: [],
      bindings: [],
      pins: [],
      pending: [],
      linked: false,
    },
    {
      "workers.history": () => [worker, { ...worker, revision: 1, instructions: "Original instructions" }],
      "factory.export": () => ({ "factory.yaml": "name: Demo", "workers/test-engineer/worker.md": "Review tests" }),
    },
  );
  fireEvent.click(await page.findByRole("button", { name: "History" }));
  const revision = await page.findByRole("combobox", { name: "Revision" });
  fireEvent.change(revision, { target: { value: "1" } });
  expect(page.getByText("Original instructions")).toBeDefined();
  expect(page.container.querySelector("details")).toBeNull();
  expect(page.container.textContent).not.toMatch(/[·•]/);
  fireEvent.click(page.getByRole("button", { name: "Close" }));
  await factory();
  fireEvent.click(page.getByRole("button", { name: "View factory files" }));
  const manifest = await page.findByRole("button", { name: "factory.yaml", pressed: true });
  expect(page.getByText("name: Demo")).toBeDefined();
  fireEvent.click(page.getByRole("button", { name: "workers/test-engineer/worker.md" }));
  expect(manifest.getAttribute("aria-pressed")).toBe("false");
  expect(page.queryByText("name: Demo")).toBeNull();
  expect(page.getByText("Review tests")).toBeDefined();
});

it("completes a command before an existing file reference without changing its target", () => {
  const path = "src/code.ts";
  const text = "/ch @" + path;
  const target = commandTarget("/c @" + path, {
    text,
    attachments: [],
    mentions: [
      { from: 4, to: text.length, kind: "path", label: "code.ts", path, source: "workspace", entryKind: "file" },
    ],
  });
  if (!target) throw new Error();
  const next = completeCommand(target, {
    name: "check",
    origin: "project",
    source: "command",
    argumentHint: null,
    description: null,
    submitOnSelect: true,
  });
  expect(next.text).toBe("/check @src/code.ts");
  expect(next.mentions).toMatchObject([
    { from: 0, to: 6, kind: "command" },
    { from: 7, to: 19, path },
  ]);
  expect(commandTarget(text, { ...next, attachments: [] })).toBeNull();
});

it("recreates saved pills and rejects attachment submissions and stale ranges", () => {
  const template = templates[0];
  if (!template) throw new Error();
  const worker = { ...template, harness: { type: "codex", model: "fixture", reasoningLevel: null } };
  const prompt = submittedInstructions({
    mode: "queue-if-active",
    input: [
      {
        type: "text",
        text: "  @project:demo ",
        mentions: [{ start: 2, end: 15, resource: { kind: "project", projectId: "demo", label: "Demo" } }],
      },
    ],
  });
  const def = definition.parse({ ...worker, ...prompt });
  expect(draftMentions(def)).toEqual([{ from: 0, to: 13, kind: "project", projectId: "demo", label: "Demo" }]);
  expect(definition.safeParse({ ...def, instructions: "@project:fake" }).success).toBe(false);
  expect(() => submittedInstructions({ mode: "queue-if-active", input: [], sendAt: 123 })).toThrow();
  expect(
    definition.safeParse({
      ...def,
      mentions: [{ start: 0, end: 13, resource: { kind: "attachment", label: "a", path: "a" } }],
    }).success,
  ).toBe(false);
});

it("keeps worktree isolation and its base branch when switching to the default machine", async () => {
  const worker = definition.parse({
    ...templates[0],
    harness: { type: "codex", model: "fixture", reasoningLevel: null },
    execution: {
      machine: { type: "existing", hostId: "other" },
      workspace: { type: "worktree", baseBranch: "release" },
    },
  });
  const { page } = workerViews(
    {
      workers: [{ ...worker, revision: 1 }],
      runs: [],
      latest: [],
      bindings: [],
      pins: [],
      pending: [],
      linked: false,
    },
    {},
  );
  fireEvent.click(await page.findByRole("button", { name: "Edit" }));
  const machine = page.getByRole("combobox", { name: "Machine" });
  fireEvent.click(machine);
  fireEvent.click(await page.findByRole("option", { name: "Project default" }));
  expect(machine).toHaveProperty("value", "Project default");
  expect(page.getByRole("combobox", { name: "Workspace" })).toHaveProperty("value", "New worktree");
  expect(page.getByRole("button", { name: "Use default branch" })).toBeDefined();
});
it("edits typed machine settings and preserves advanced JSON", () => {
  let value: string | undefined;
  const page = render(
    <Inputs
      schema={{
        type: "object",
        properties: { region: { type: "string", enum: ["east", "west"] }, cores: { type: "integer" } },
      }}
      label="Machine"
      value='{"cores":4}'
      required
      onChange={(next) => {
        value = next;
      }}
    />,
  );
  fireEvent.change(page.getByRole("combobox", { name: "region" }), { target: { value: "west" } });
  expect(value).toBe('{"cores":4,"region":"west"}');
  fireEvent.click(page.getByRole("button", { name: "Edit JSON" }));
  expect(page.getByRole("textbox", { name: "Machine inputs (JSON)" })).toBeDefined();
});

it("previews a worker from the thread menu with a strict conversation origin", async () => {
  const worker = definition.parse({
    ...templates[0],
    harness: { type: "codex", model: "fixture", reasoningLevel: null },
  });
  selectThread({ projectId, threadId: "thr_parent", environmentId: "env_demo" });
  const page = renderSlot<Record<string, never>, typeof managementContract>(
    { component: ThreadOverlay },
    {},
    {
      experimental_rpcContract: managementContract,
      rpc: {
        ...defaultRpc,
        "workers.list": () => ({
          linked: false,
          workers: [{ ...worker, revision: 1 }],
          bindings: [],
          runs: [],
          latest: [],
          pins: [],
          pending: [],
        }),
        "workers.destination": ({ origin }) => {
          expect(origin).toEqual({
            kind: "conversation",
            threadId: "thr_parent",
            environmentId: "env_demo",
            reuse: true,
          });
          return {
            machine: "Test Studio",
            workspace: "Branch",
            hostId: "machine",
            environmentId: "env_demo",
            branch: null,
            token: "a".repeat(64),
            provision: false,
          };
        },
      },
    },
  );
  fireEvent.click(await page.findByRole("button", { name: worker.title }));
  expect(await page.findByText("Test Studio")).toBeDefined();
});

it("searches by description and confirms a primary change with both displayed revisions", async () => {
  const workers = templates
    .map((t, i) =>
      definition.parse({
        ...t,
        role: i ? "verify" : "foreman",
        harness: { type: "codex", model: "example", reasoningLevel: "high" },
      }),
    )
    .map((w, i) => ({ ...w, revision: i + 1 }));
  let saved = false;
  const { page, factory } = workerViews(
    {
      workers,
      runs: [],
      latest: [{ name: "test-engineer", state: "idle", started: Date.now() }],
      bindings: [
        { projectId, name: "test-engineer", revision: 2, triggerId: "trg_a", triggerRevision: 1, brief: "Run tests" },
      ],
      pins: [],
      pending: [],
      linked: true,
    },
    {
      "factory.primary": (input) => {
        expect(input).toEqual({
          projectId,
          linked: true,
          current: { name: "code-reviewer", revision: 1 },
          next: { name: "test-engineer", revision: 2 },
        });
        saved = true;
        return true;
      },
    },
  );
  const search = await page.findByRole("searchbox");
  expect(await page.findByText("idle")).toBeDefined();
  expect(page.queryByText("foreman")).toBeNull();
  expect(page.getByRole("button", { name: "1 trigger" })).toBeDefined();
  fireEvent.change(search, { target: { value: "REGRESSION" } });
  expect(page.getAllByRole("article")).toHaveLength(1);
  fireEvent.change(search, { target: { value: "verify" } });
  expect(page.queryByRole("article")).toBeNull();
  fireEvent.click(page.getByRole("button", { name: "Clear search" }));
  expect(page.getAllByRole("article")).toHaveLength(2);
  await factory();
  fireEvent.change(page.getByRole("combobox", { name: "Primary worker" }), { target: { value: "test-engineer" } });
  expect(page.getByText(/Saving suspends/)).toBeDefined();
  expect(page.getByText(/rewrites both/)).toBeDefined();
  expect(saved).toBe(false);
  fireEvent.click(page.getByRole("button", { name: "Change primary worker" }));
  await page.findByRole("button", { name: "Factory settings" });
  expect(saved).toBe(true);
});

it("previews the same global revision across projects without pinning", async () => {
  const worker = {
    name: "review",
    title: "Reviewer",
    instructions: "Find regressions",
    harness: { type: "codex", model: "fixture", reasoningLevel: null },
    revision: 4,
  };
  const page = projectPage(
    "",
    {
      "library.list": () => [worker],
      "workers.list": () => ({ linked: false, pins: [], workers: [], bindings: [], pending: [], runs: [], latest: [] }),
      "workers.destination": (input) => {
        expect(input).toMatchObject({
          name: "review",
          library: true,
          revision: 4,
          origin: { kind: "manual" },
        });
        return {
          machine: input.projectId === "proj_other" ? "Review machine" : "Demo machine",
          workspace: "Checkout",
          hostId: "machine",
          environmentId: null,
          branch: null,
          token: "a".repeat(64),
          provision: false,
        };
      },
    },
    projectId,
  );
  fireEvent.click(await page.findByRole("button", { name: "Run" }));
  fireEvent.click(await page.findByRole("combobox", { name: "Project" }));
  fireEvent.click(await page.findByRole("option", { name: "Other" }));
  expect(page.queryByText(/Pin and preview/)).toBeNull();
  expect(await page.findByText("Review machine")).toBeDefined();
  expect(page.getByRole("combobox", { name: "Project" })).toHaveProperty("value", "Other");
});

it("opens a global catalog draft and catches an existing library ID before saving", async () => {
  const page = projectPage("library/code-reviewer", {
    "library.list": () => [
      {
        name: "code-reviewer",
        title: "Existing",
        instructions: "Review",
        harness: { type: "codex", model: "fixture", reasoningLevel: null },
        revision: 1,
      },
    ],
    "workers.list": () => ({ linked: false, pins: [], workers: [], bindings: [], pending: [], runs: [], latest: [] }),
  });
  expect(await page.findByText(/already in the library/)).toBeDefined();
  fireEvent.change(page.getByRole("textbox", { name: "Worker ID" }), { target: { value: "other-reviewer" } });
  expect(page.queryByText(/already in the library/)).toBeNull();
});

it("flags a malformed worker ID on the field and says why a save was refused", async () => {
  const page = projectPage("", {}, projectId);
  fireEvent.click(await page.findByRole("button", { name: "Code Reviewer" }));
  const field = page.getByRole("textbox", { name: "Worker ID" });
  fireEvent.change(field, { target: { value: "My Worker" } });
  expect(field.getAttribute("aria-invalid")).toBe("true");
  const reason = document.getElementById(field.getAttribute("aria-describedby") ?? "");
  expect(reason?.textContent).toMatch(/Start the worker ID with a lowercase letter/);
  const [submit, save] = page.getAllByRole("button", { name: "Save worker" });
  expect(save).toHaveProperty("disabled", true);
  // The composer can still submit. The refusal names what to fix, not the instructions or attachments.
  await page.behavior.setComposerText("Review the diff");
  if (submit) fireEvent.click(submit);
  expect(
    (await page.findByText(/Check the worker name, ID, provider and model/)).closest(".bbui-feedback"),
  ).toBeTruthy();
  expect(page.queryByText(/remove any attachments/)).toBeNull();
  fireEvent.change(field, { target: { value: "my-worker" } });
  expect(field.getAttribute("aria-invalid")).toBe("false");
  expect(page.queryByText(/Start the worker ID with a lowercase letter/)).toBeNull();
});

it("shows a single worker with project usage for a saved revision and a one-off run", async () => {
  const shared = {
    name: "reviewer",
    title: "Reviewer",
    instructions: "Check tests",
    revision: 3,
    harness: { type: "codex", model: "fixture", reasoningLevel: null },
  };
  const page = projectPage(
    "",
    {
      "library.list": () => [shared],
      "workers.overview": () => ({
        projects: [
          {
            projectId,
            linked: false,
            pins: [{ name: shared.name, revision: 2 }],
            workers: [{ ...shared, role: "foreman", revision: 1 }],
            bindings: [],
            latest: [],
          },
        ],
        recent: [{ name: shared.name, projectId: "proj_other", started: 1, state: "idle" }],
      }),
    },
    projectId,
  );
  fireEvent.click(await page.findByRole("button", { name: "2 projects" }));
  expect(page.getAllByRole("article")).toHaveLength(1);
  expect(page.getByText("Library revision 2")).toBeDefined();
  expect(page.getByText("Recent run")).toBeDefined();
  expect(page.queryByRole("combobox", { name: "Filter by project" })).toBeNull();
});
