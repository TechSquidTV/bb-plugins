import { expect, it } from "vite-plus/test";
import type { TaskPlan } from "../src/core/tasks";
import type { Hook } from "../src/core/webhooks";
import { trimValues, validateDraft, type DraftInput } from "../src/ui/triggers/form/validate";
import { hookFixtures } from "./webhook-fixture";

const health = { configured: true, lastVerifiedAt: null, lastErrorAt: null };
const [github] = hookFixtures({ github: health, sentry: health });
const schedule: DraftInput = {
  projectId: "proj_demo",
  type: "cron.tick",
  values: { cron: "0 9 * * 1", timeZone: "UTC" },
  name: "Weekly",
  plan: null,
  hook: undefined,
  watchTracker: "",
};
const plan: TaskPlan = {
  title: "Review",
  instructions: "",
  mode: "automatic",
  status: "backlog",
  trackerId: "tracker",
  reference: null,
};

it("accepts a complete draft", () => {
  const check = validateDraft(schedule);
  expect(check.blockers).toEqual([]);
  expect([...check.fields]).toEqual([]);
  expect(check.blocked).toBe(false);
  expect(check.parsed.success).toBe(true);
});

it("lists what blocks an empty draft in form order", () => {
  const check = validateDraft({ ...schedule, projectId: "", type: "", values: {}, name: "" });
  expect(check.blockers).toEqual(["Choose a BB project.", "Choose an event under When."]);
  expect(check.fields.has("name")).toBe(true);
  expect(check.blocked).toBe(true);
});

it("trims values and drops empty ones from the conditions", () => {
  expect(trimValues({ cron: " 0 9 * * 1 ", timeZone: "" })).toEqual({ cron: "0 9 * * 1", timeZone: "" });
  const check = validateDraft({ ...schedule, values: { cron: " 0 9 * * 1 ", timeZone: "UTC", extra: " " } });
  expect(check.config).toEqual({ cron: "0 9 * * 1", timeZone: "UTC" });
});

it("reports invalid condition fields by name", () => {
  const check = validateDraft({
    ...schedule,
    type: "github.issue",
    values: { action: "edited", repositoryId: "42" },
    hook: github,
  });
  expect([...check.fields]).toEqual(["action"]);
  expect(check.blockers).toEqual([]);
  expect(check.blocked).toBe(true);
});

it("asks for a connected resource on an external event", () => {
  const draft: DraftInput = { ...schedule, type: "github.issue", values: { action: "opened", repositoryId: "42" } };
  expect(validateDraft(draft).blockers).toEqual(["Choose a connected repository under When, or connect one."]);
  expect(validateDraft({ ...draft, hook: github }).blockers).toEqual([]);
});

it("refuses a resource the webhook no longer allows", () => {
  const check = validateDraft({
    ...schedule,
    type: "github.issue",
    values: { action: "opened", repositoryId: "7" },
    hook: github,
  });
  expect(check.blockers).toEqual(["The chosen resource is no longer allowed by its webhook. Choose a connected one."]);
});

it("needs a watched task once a tracker is chosen", () => {
  const draft: DraftInput = { ...schedule, type: "bb.task.changed", values: {}, watchTracker: "tracker" };
  const check = validateDraft(draft);
  expect(check.unwatched).toBe(true);
  expect(check.blockers).toEqual(["Choose a task to watch, or watch any task in this project."]);
  expect(validateDraft({ ...draft, watchTracker: "" }).blockers).toEqual([]);
});

it("keeps bearer webhooks in review and reports unmapped filters", () => {
  const hook: Hook = {
    ...github!,
    settings: {
      label: "Deploys",
      provider: "custom",
      custom: { auth: "bearer", eventName: "type", deliveryId: "id" },
      scopes: [{ type: "custom.webhook", projectId: "proj_demo", config: { eventName: "deploy" } }],
    },
  };
  const check = validateDraft({
    ...schedule,
    type: "custom.webhook",
    values: { eventName: "deploy", status: "ok" },
    plan,
    hook,
  });
  expect(check.unmapped).toEqual(["status"]);
  expect(check.unavailable).toEqual(["status", "resource", "value"]);
  expect(check.blockers).toEqual([
    "Clear the filters this webhook does not map, or choose another webhook.",
    "Bearer webhooks need manual review. Use a signed webhook for automatic creation.",
  ]);
});

it("blocks on task plan errors", () => {
  const check = validateDraft({ ...schedule, plan: { ...plan, title: " ", trackerId: "" } });
  expect(check.errors).toEqual({ title: "Enter a task title.", trackerId: "Choose a linked tracker for this task." });
  expect(check.blockers).toEqual([]);
  expect(check.blocked).toBe(true);
});
