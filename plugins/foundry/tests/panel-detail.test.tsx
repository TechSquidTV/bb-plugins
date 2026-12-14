// @vitest-environment happy-dom
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vite-plus/test";
import type { Subscription as Reader } from "../src/core/views";
import { queries, type Result } from "../src/ui/data/queries";
import { keepDraft } from "../src/ui/shared/settings-handoff";
import { preset, recipient, threadOutputs } from "./fixtures";
import {
  Panel,
  projectId,
  trigger,
  detail,
  access,
  summary,
  empty,
  path,
  pick,
  projectPage,
  deployHooks,
  resetPanel,
} from "./panel-fixture";

afterEach(resetPanel);

it("retains both activity pages, inspects recorded evidence and announces zero active readers", async () => {
  const occurrence = "2026-12-12T05:00:00.000Z";
  const fired = {
    eventId: "evt_fired",
    subject: "thr_fired",
    revision: 1,
    reason: "matched",
    firingId: "fire_1",
    occurredAt: occurrence,
    data: { providerId: "codex", scope: "root" },
  } as const;
  const skipped = {
    ...fired,
    eventId: "evt_skipped",
    subject: "thr_skipped",
    firingId: null,
    data: { providerId: "other", scope: "root" },
    reason: "mismatch",
  } as const;
  const slot = projectPage(path, {
    "manage.list": () => ({ ...empty, items: [summary], projectEmpty: false, paused: false }),
    "manage.detail": () => ({ ...detail, trigger, subscriptions: [] }),
    "manage.activity": ({ view, cursor }) =>
      view === "firings" || cursor ? { ...empty, items: [fired] } : { items: [skipped], nextCursor: "fixture-page" },
    "manage.inspect": () => ({
      revision: 1,
      eventId: skipped.eventId,
      reason: skipped.reason,
      event: null,
      compared: null,
      duplicateCount: 2,
      firingId: null,
    }),
  });
  await slot.findByText("No plugins receive these matches.", { exact: false });
  fireEvent.click(await slot.findByRole("button", { name: /Skipped/ }));
  await slot.findByText("Missing or expired");
  fireEvent.click(
    slot.getAllByRole("button", { name: /Copy thread id/i })[0] ?? slot.getByRole("button", { name: /Copy event id/i }),
  );
  expect(slot.inspection.experimental_clipboardWrites[0]).toEqual({ text: "thr_skipped" });
  fireEvent.click(slot.getByRole("button", { name: "Load more" }));
  await slot.findByRole("button", { name: /Fired/ });
  const view = slot.getByRole("combobox", { name: "Activity view" });
  fireEvent.change(view, { target: { value: "firings" } });
  await slot.findByRole("button", { name: /Fired/ });
  expect(slot.queryByRole("button", { name: /Skipped/ })).toBeNull();
  fireEvent.change(view, { target: { value: "decisions" } });
  await slot.findByRole("button", { name: /Skipped/ });
  expect(slot.queryByRole("button", { name: "Load more" })).toBeNull();
});

it("reloads an edit conflict without overwriting the typed filter", async () => {
  let latest = trigger;
  const slot = projectPage(path + "/edit", {
    "manage.list": () => ({ ...empty, items: [summary], projectEmpty: false, paused: false }),
    "manage.detail": () => ({ ...detail, trigger: latest, subscriptions: [access] }),
    "manage.edit": ({ revision, config }) => {
      if (latest.revision !== revision) throw new Error("revision_conflict");
      latest = { ...latest, revision: revision + 1, type: "bb.thread.created", config, enabled: false };
      return latest;
    },
  });
  const provider = await slot.findByRole("combobox", { name: "Provider" });
  expect(slot.getByRole("textbox", { name: "Name" })).toHaveProperty("readOnly", true);
  expect(slot.getByText(recipient)).toBeDefined();
  latest = { ...trigger, revision: 2, type: "bb.thread.created", config: { providerId: "pi" } };
  pick(provider, "claude-code");
  fireEvent.click(slot.getByRole("button", { name: "Save disabled revision" }));
  fireEvent.click(await slot.findByRole("button", { name: "Reload current revision" }));
  await slot.findByText("Revision 2 → 3");
  expect(provider).toHaveProperty("value", "claude-code");
  fireEvent.click(slot.getByRole("button", { name: "Save disabled revision" }));
  await waitFor(() =>
    expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: path + "/activity" } }),
  );
});

it("keeps the webhook chosen in the draft when an edit conflict is reloaded", async () => {
  const [first, second] = deployHooks();
  if (!first || !second) throw new Error("Missing deploy hooks");
  const deploy = { ...trigger, type: "custom.webhook" as const, config: { eventName: "deploy" }, webhookId: first.id };
  let latest = deploy;
  const slot = projectPage(path + "/edit", {
    "webhooks.list": deployHooks,
    "manage.list": () => ({ ...empty, items: [{ ...summary, ...deploy }], projectEmpty: false, paused: false }),
    "manage.detail": () => ({ ...detail, trigger: latest, subscriptions: [], plan: null }),
    "manage.edit": ({ revision }) => {
      if (latest.revision !== revision) throw new Error("revision_conflict");
      latest = { ...latest, revision: revision + 1, enabled: false };
      return latest;
    },
  });
  pick(await slot.findByRole("combobox", { name: "Event" }), "Deploy 1");
  await slot.findByText("Webhook: Deploy 0 → Deploy 1");
  latest = { ...deploy, revision: 2 };
  fireEvent.click(slot.getByRole("button", { name: "Save disabled revision" }));
  fireEvent.click(await slot.findByRole("button", { name: "Reload current revision" }));
  await slot.findByText("Revision 2 → 3");
  expect(slot.getByText("Webhook: Deploy 0 → Deploy 1")).toBeDefined();
  fireEvent.click(slot.getByRole("button", { name: "Save disabled revision" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls.filter(({ method }) => method === "manage.edit").at(-1)).toMatchObject({
      input: { revision: 2, webhookId: second.id },
    }),
  );
});

it("keeps an edit through a settings visit that outlasts the query cache, and still reports a newer revision", async () => {
  let latest = trigger;
  const handlers = {
    "manage.list": () => ({ ...empty, items: [summary], projectEmpty: false, paused: false }),
    "manage.detail": () => ({ ...detail, trigger: latest, subscriptions: [] }),
    "manage.edit": ({ revision }: { revision: number }): Result<"manage.edit"> => {
      if (latest.revision !== revision) throw new Error("revision_conflict");
      return latest;
    },
  };
  const before = projectPage(path + "/edit", handlers);
  pick(await before.findByRole("combobox", { name: "Provider" }), "claude-code");
  // Another client saves revision 2 and the open form sees it before the settings visit.
  latest = { ...trigger, revision: 2, type: "bb.thread.created", config: { providerId: "pi" } };
  await queries.invalidateQueries({ queryKey: ["project"] });
  keepDraft();
  cleanup();
  // A visit longer than the cache keeps idle data.
  queries.clear();
  const back = projectPage(path + "/edit", handlers);
  expect(await back.findByRole("combobox", { name: "Provider" })).toHaveProperty("value", "claude-code");
  expect(back.getByText("Revision 1 → 2")).toBeDefined();
  fireEvent.click(back.getByRole("button", { name: "Save disabled revision" }));
  expect(await back.findByRole("button", { name: "Reload current revision" })).toBeDefined();
  expect(back.inspection.rpcCalls.find(({ method }) => method === "manage.edit")).toMatchObject({
    input: { revision: 1, config: { providerId: "claude-code" } },
  });
});

it("previews grants before writing and confirms revocation with the retained-copy warning", async () => {
  let readers: Reader[] = [];
  const slot = projectPage(path + "/subscribers", {
    "manage.list": () => ({ ...empty, items: [summary], projectEmpty: false, paused: false }),
    "manage.detail": () => ({ ...detail, trigger, subscriptions: readers }),
    "manage.previewGrant": (input) => ({ ...input, fields: ["event.subject"], startingPosition: "tail" }),
    "manage.grant": () => {
      readers = [access];
      return access;
    },
    "manage.revoke": ({ subscriptionId }) => {
      readers = [];
      return { subscriptionId };
    },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Add subscriber" }));
  fireEvent.change(await slot.findByRole("combobox", { name: "Recipient plugin" }), { target: { value: recipient } });
  fireEvent.click(slot.getByRole("button", { name: "Preview grant" }));
  const approve = within(await slot.findByRole("dialog"));
  expect(approve.getByText("Future matches only, starting at approval")).toBeDefined();
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.grant")).toBe(false);
  fireEvent.click(approve.getByRole("button", { name: "Confirm grant" }));
  fireEvent.click(await slot.findByRole("button", { name: /Revoke fixture-dashboard/ }));
  const revoke = within(await slot.findByRole("dialog"));
  expect(revoke.getByText(/may keep copies/)).toBeDefined();
  fireEvent.click(revoke.getByRole("button", { name: "Revoke access" }));
  await slot.findByText(`Access revoked for ${recipient}.`);
  expect(slot.inspection.rpcCalls).toContainEqual({
    method: "manage.revoke",
    input: { projectId, triggerId: trigger.id, subscriptionId: access.subscriptionId },
  });
});

it("shows predicate and eligibility separately when a disabled draft matches", async () => {
  const draft = { ...trigger, enabled: false };
  const slot = projectPage(path + "/test", {
    "manage.list": () => ({ ...empty, items: [{ ...summary, enabled: false }], projectEmpty: false, paused: false }),
    "manage.detail": () => ({ ...detail, trigger: draft, subscriptions: [], canDiscard: true }),
    "manage.test": () => ({
      revision: 1,
      matched: true,
      outputs: threadOutputs,
      wouldFire: false,
      reason: "disabled",
      compared: [{ field: "providerId", actual: "codex", expected: "codex" }],
      affectedSubscriptions: [],
    }),
  });
  fireEvent.click(await slot.findByRole("button", { name: "Run preview" }));
  await slot.findByText("Would skip");
  const outputs = within(slot.getByRole("region", { name: "Source outputs" }));
  expect(outputs.getByText("bb.thread")).toBeDefined();
  expect(outputs.getByText("Provider ID")).toHaveProperty("textContent", "Provider ID");
  expect(outputs.getByText("thr_demo")).toBeDefined();
  expect(outputs.getByRole("button", { name: "Copy thread.providerid variable" })).toBeDefined();
  expect(slot.getByText("Match")).toBeDefined();
  expect(slot.getByText("Nothing was recorded.")).toBeDefined();
  expect(slot.getByRole("button", { name: "Enable" })).toBeDefined();
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.activation")).toBe(false);
  fireEvent.click(outputs.getByRole("button", { name: "Insert thread.id" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: path + "/edit" } });
  slot.lifecycle.rerender(<Panel subPath={path + "/edit"} />);
  const instructions = await slot.findByRole("group", { name: "Task description" });
  expect(instructions.querySelector("[data-variable='thread.id']")).toBeTruthy();
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.edit")).toBe(false);
});

it("clears eligibility after disabling, pausing or revoking a grant", async () => {
  let enabled = true;
  let paused = false;
  let readers: Reader[] = [access];
  const slot = projectPage(path + "/test", {
    "manage.list": () => ({ ...empty, items: [{ ...summary, enabled }], projectEmpty: false, paused }),
    "manage.detail": () => ({ ...detail, trigger: { ...trigger, enabled }, subscriptions: readers, paused }),
    "manage.activation": (input) => {
      enabled = input.enabled;
      return { ...trigger, enabled };
    },
    "manage.test": () => ({
      revision: 1,
      matched: true,
      outputs: threadOutputs,
      wouldFire: true,
      reason: "matched",
      compared: [{ field: "providerId", expected: "codex", actual: "codex" }],
      affectedSubscriptions: readers,
    }),
  });
  const preview = async () => {
    fireEvent.click(await slot.findByRole("button", { name: "Run preview" }));
    await slot.findByText("Would fire");
  };
  await preview();
  fireEvent.click(slot.getByRole("button", { name: "Disable" }));
  await slot.findByRole("button", { name: "Enable" });
  expect(slot.queryByText("Would fire")).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Enable" }));
  await slot.findByRole("button", { name: "Disable" });
  await preview();
  readers = [];
  await slot.behavior.emitRealtime("changed", null);
  await waitFor(() => expect(slot.queryByText("Would fire")).toBeNull());
  await preview();
  paused = true;
  await slot.behavior.emitRealtime("changed", null);
  await waitFor(() => expect(slot.queryByText("Would fire")).toBeNull());
});

it("ignores a preview response arriving after the trigger was disabled", async () => {
  let enabled = true;
  let complete: (value: Result<"manage.test">) => void = () => {};
  const delayed = new Promise<Result<"manage.test">>((resolve) => {
    complete = resolve;
  });
  const slot = projectPage(path + "/test", {
    "manage.list": () => ({ ...empty, items: [{ ...summary, enabled }], projectEmpty: false, paused: false }),
    "manage.detail": () => ({ ...detail, trigger: { ...trigger, enabled }, subscriptions: [] }),
    "manage.test": () => delayed,
  });
  fireEvent.click(await slot.findByRole("button", { name: "Run preview" }));
  await slot.findByText("Testing…");
  enabled = false;
  await slot.behavior.emitRealtime("changed", null);
  await slot.findByRole("button", { name: "Enable" });
  complete({
    revision: 1,
    matched: true,
    outputs: threadOutputs,
    wouldFire: true,
    reason: "matched",
    compared: [{ field: "providerId", expected: "codex", actual: "codex" }],
    affectedSubscriptions: [],
  });
  await slot.findByRole("button", { name: "Run preview" });
  expect(slot.queryByText("Would fire")).toBeNull();
});

it("requires separate confirmation to activate automatic creation for the displayed revision", async () => {
  const plan = {
    trackerId: "tracker",
    title: "Review failure",
    instructions: "Check status",
    mode: "automatic",
    status: "todo",
    reference: null,
  } as const;
  const slot = projectPage(path, {
    "tasks.projects": () => [{ id: "tracker", name: "Demo tasks", prefix: "DEMO" }],
    "manage.list": () => ({ ...empty, items: [summary], projectEmpty: false, paused: false }),
    "manage.detail": () => ({ ...detail, trigger: { ...trigger, enabled: false }, subscriptions: [], plan }),
    "manage.activity": () => empty,
    "manage.activation": () => trigger,
  });
  fireEvent.click(await slot.findByRole("button", { name: "Enable" }));
  const dialog = within(slot.getByRole("dialog"));
  await dialog.findByText(/Demo tasks/);
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.activation")).toBe(false);
  fireEvent.click(dialog.getByRole("button", { name: "Enable and create tasks" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "manage.activation",
      input: { projectId, triggerId: trigger.id, revision: 1, enabled: true, confirmAutomatic: true },
    }),
  );
});

it("offers a duplicate and requires explicit confirmation to archive a trigger", async () => {
  const slot = projectPage(path, {
    "manage.list": () => ({ ...empty, items: [summary], paused: false, projectEmpty: false }),
    "manage.detail": () => ({ ...detail, trigger, subscriptions: [] }),
    "manage.activity": () => empty,
    "manage.archive": () => ({ ...trigger, enabled: false, archived: true }),
  });
  fireEvent.click(await slot.findByRole("button", { name: "More actions" }));
  fireEvent.click(slot.getByRole("button", { name: "Duplicate" }));
  expect(slot.inspection.navigateCalls.at(-1)).toMatchObject({ options: { subPath: path + "/duplicate" } });
  slot.lifecycle.rerender(<Panel subPath={path + "/duplicate"} />);
  expect(await slot.findByRole("textbox", { name: "Name" })).toHaveProperty("value", "Copy of watch-codex");
  slot.lifecycle.rerender(<Panel subPath={path} />);
  fireEvent.click(await slot.findByRole("button", { name: "More actions" }));
  fireEvent.click(slot.getByRole("button", { name: "Archive" }));
  const dialog = within(await slot.findByRole("dialog"));
  expect(slot.inspection.rpcCalls.some((call) => call.method === "manage.archive")).toBe(false);
  fireEvent.click(dialog.getByRole("button", { name: "Archive" }));
  await waitFor(() =>
    expect(slot.inspection.rpcCalls).toContainEqual({
      method: "manage.archive",
      input: { projectId, triggerId: trigger.id, revision: 1, archived: true },
    }),
  );
});

it("inserts the selected path into a saved plan without copying the retained value or saving an edit", async () => {
  const retained = {
    id: "evt_actual",
    subject: "thr_actual",
    occurredAt: threadOutputs.event.occurredAt,
    data: { providerId: "test-provider", scope: "root" },
  } as const;
  const slot = projectPage(path + "/test", {
    "manage.list": () => ({ ...empty, items: [summary], projectEmpty: false, paused: false }),
    "manage.detail": () => ({
      ...detail,
      trigger,
      subscriptions: [],
      plan: {
        title: "Investigate",
        trackerId: "tracker",
        reference: null,
        instructions: "Keep this text",
        status: "todo",
        mode: "review",
        includeEventDetails: true,
      },
    }),
    "tasks.projects": () => [{ id: "tracker", name: "Demo", prefix: "DEMO" }],
    "manage.events": () => ({ items: [retained], nextCursor: null }),
    "manage.test": () => ({
      revision: 1,
      matched: false,
      wouldFire: false,
      reason: "mismatch",
      outputs: {
        ...threadOutputs,
        event: { ...threadOutputs.event, id: retained.id },
        thread: { ...retained.data, id: retained.subject },
      },
      compared: [],
      affectedSubscriptions: [],
    }),
  });
  fireEvent.change(await slot.findByRole("combobox", { name: "Event to test" }), { target: { value: "retained" } });
  fireEvent.change(await slot.findByRole("combobox", { name: "Retained event" }), { target: { value: retained.id } });
  fireEvent.click(slot.getByRole("button", { name: "Run preview" }));
  const outputs = within(await slot.findByRole("region", { name: "Source outputs" }));
  fireEvent.change(outputs.getByRole("combobox"), { target: { value: "title" } });
  fireEvent.click(outputs.getByRole("button", { name: "Insert thread.providerId" }));
  slot.lifecycle.rerender(<Panel subPath={path + "/edit"} />);
  const title = await slot.findByRole("textbox", { name: "Task title" });
  expect(title.textContent).toBe("Investigate Provider ID");
  expect(title.querySelector("[data-variable='thread.providerId']")?.getAttribute("title")).toContain("Example: codex");
  expect(slot.inspection.composer.draft.text).toBe("Keep this text");
  expect(slot.getByRole("checkbox", { name: "Include event details in task description" })).toHaveProperty(
    "checked",
    true,
  );
  expect(slot.inspection.rpcCalls.some(({ method }) => method === "manage.edit")).toBe(false);
});

it("keeps the decision and mapped variables visible when a task title is empty", async () => {
  const [hook] = deployHooks();
  if (!hook) throw new Error("Missing deploy hook");
  const deploy = { ...trigger, type: "custom.webhook" as const, config: { eventName: "deploy" }, webhookId: hook.id };
  const slot = projectPage(path + "/test", {
    "webhooks.list": deployHooks,
    "manage.list": () => ({ ...empty, items: [{ ...summary, ...deploy }], projectEmpty: false, paused: false }),
    "manage.detail": () => ({
      ...detail,
      trigger: deploy,
      subscriptions: [],
      plan: {
        mode: "review",
        title: "{{status}}",
        instructions: "",
        trackerId: "tracker",
        reference: null,
        status: "todo",
      },
    }),
    "manage.test": () => ({
      revision: 1,
      matched: true,
      wouldFire: true,
      reason: "matched",
      compared: [],
      affectedSubscriptions: [],
      outputs: {
        type: "custom.webhook",
        eventName: "deploy",
        status: "",
        resource: "",
        value: "",
        event: threadOutputs.event,
        trigger: threadOutputs.trigger,
        formatted: threadOutputs.formatted,
      },
      generationError: "empty_title",
    }),
  });
  fireEvent.click(await slot.findByRole("button", { name: "Run preview" }));
  await slot.findByText(/The task title is empty for this event/);
  expect(slot.getByText("Would fire")).toBeDefined();
  const outputs = within(slot.getByRole("region", { name: "Source outputs" }));
  expect(outputs.getByRole("button", { name: "Insert status" })).toBeDefined();
  expect(outputs.queryByRole("button", { name: "Insert value" })).toBeNull();
});

it.each([true, false])("requires a matching preset before approving agent runs (current %s)", async (current) => {
  const saved = { ...trigger, type: "bb.task.changed", config: { change: "status" }, enabled: false } as const;
  const plan = {
    trackerId: "tracker",
    title: "Review",
    instructions: "Check status",
    mode: "automatic",
    status: "todo",
    reference: null,
    agent: { id: preset.id, fingerprint: preset.fingerprint },
  } as const;
  const slot = projectPage(path, {
    "tasks.projects": () => [{ id: "tracker", name: "Demo tasks", prefix: "DEMO" }],
    "tasks.presets": () => [{ ...preset, fingerprint: current ? preset.fingerprint : "b".repeat(64) }],
    "manage.detail": () => ({ ...detail, trigger: saved, subscriptions: [], plan }),
    "manage.activity": () => empty,
    "manage.activation": () => ({ ...saved, enabled: true }),
  });
  fireEvent.click(await slot.findByRole("button", { name: "Enable" }));
  const dialog = within(slot.getByRole("dialog"));
  const button = dialog.getByRole("button", { name: "Enable and run agents" });
  await dialog.findByText(current ? "Accept edits" : /Cannot verify/);
  expect(button).toHaveProperty("disabled", !current);
  expect(slot.inspection.rpcCalls.some((c) => c.method === "manage.activation")).toBe(false);
  if (current) {
    fireEvent.click(button);
    await waitFor(() =>
      expect(slot.inspection.rpcCalls).toContainEqual({
        method: "manage.activation",
        input: {
          projectId,
          triggerId: trigger.id,
          revision: 1,
          enabled: true,
          confirmAutomatic: true,
          confirmAgent: true,
        },
      }),
    );
  }
});
