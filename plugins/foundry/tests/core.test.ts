import { expect, it } from "vite-plus/test";
import { compare, evaluate, sample } from "../src/core/match";
import { actionSpan, firingSpan } from "../src/core/otel";
import { resourceConfig, resourceKind, resourceSources } from "../src/core/resources";
import { dedupeLifetime, historyLifetime, retention } from "../src/core/retention";
import { label, positiveId, repositoryName, withoutControls } from "../src/core/schema";
import type { TriggerEvent } from "../src/core/sources";

const day = 24 * 60 * 60 * 1000;
const opened: TriggerEvent = {
  id: "evt_1",
  projectId: "proj_demo",
  type: "github.issue",
  schemaVersion: 1,
  subject: "81",
  occurredAt: "2026-12-12T10:00:00.000Z",
  data: { repositoryId: "91", action: "opened", authorId: "7", issueNumber: 3 },
};

it("compares every condition field and treats an unset one as a wildcard", () => {
  expect(compare({ type: "github.issue", config: { repositoryId: "91", action: "triaged" } }, opened.data)).toEqual([
    { field: "repositoryId", expected: "91", actual: "91" },
    { field: "action", expected: "triaged", actual: "opened" },
    { field: "authorId", expected: null, actual: "7" },
  ]);
});

it("separates a predicate match from live eligibility", () => {
  const trigger = { type: "github.issue", config: { repositoryId: "91", action: "opened" }, enabled: true } as const;
  expect(evaluate(trigger, false, opened)).toMatchObject({ matched: true, wouldFire: true, reason: "matched" });
  expect(evaluate({ ...trigger, enabled: false }, false, opened)).toMatchObject({
    matched: true,
    wouldFire: false,
    reason: "disabled",
  });
  expect(evaluate(trigger, true, opened)).toMatchObject({ matched: true, wouldFire: false, reason: "paused" });
  // A mismatch wins over pause and disable, so the reason explains the predicate first.
  expect(
    evaluate({ ...trigger, config: { repositoryId: "92", action: "opened" }, enabled: false }, true, opened),
  ).toMatchObject({ matched: false, wouldFire: false, reason: "mismatch" });
});

it("refuses to evaluate an event of another type", () => {
  const trigger = { type: "bb.thread.created", config: {}, enabled: true } as const;
  expect(() => evaluate(trigger, false, opened)).toThrow("event_not_found");
});

it("generates a matching sample from the source sample and the trigger's conditions", () => {
  const definition = { type: "github.issue", config: { repositoryId: "91", action: "triaged" } } as const;
  expect(sample(definition)).toEqual({ repositoryId: "91", action: "triaged", authorId: "1", issueNumber: 1 });
  expect(evaluate({ ...definition, enabled: true }, false)).toMatchObject({ matched: true, reason: "matched" });
});

it("blanks unmapped custom fields in the sample so their filters cannot match", () => {
  const definition = { type: "custom.webhook", config: { eventName: "deploy", status: "ok" } } as const;
  expect(sample(definition, ["status", "value"])).toEqual({
    eventName: "deploy",
    status: "",
    resource: "production",
    value: "",
  });
  expect(evaluate({ ...definition, enabled: true }, false, undefined, ["status"])).toMatchObject({
    matched: false,
    reason: "mismatch",
  });
  // Unmapped fields only apply to custom webhooks.
  expect(sample({ type: "bb.thread.created", config: {} }, ["status"])).toEqual({
    scope: "root",
    providerId: "codex",
  });
});

it("keeps occurrence keys longer than history", () => {
  expect(historyLifetime).toBe(retention.historyDays * day);
  expect(dedupeLifetime).toBe(retention.deduplicationDays * day);
  expect(dedupeLifetime).toBeGreaterThan(historyLifetime);
  expect(retention).toEqual({ historyDays: 30, deduplicationDays: 90, eventPayloads: 10_000, decisions: 10_000 });
});

it("shares one saved repository list between GitHub issues and pull requests", () => {
  expect(resourceKind("github.pull_request")).toBe("github.issue");
  expect(resourceSources("github.issue")).toEqual(["github.issue", "github.pull_request"]);
  expect(resourceSources("sentry.issue")).toEqual(["sentry.issue"]);
  expect(Object.keys(resourceConfig("sentry.issue").shape)).toEqual(["installationId", "sentryProjectId"]);
  expect(Object.keys(resourceConfig("custom.webhook").shape)).toEqual(["eventName"]);
});

it("reports only identifiers in firing and action spans", () => {
  const span = firingSpan({
    firingId: "fire_1",
    projectId: "proj_demo",
    triggerId: "trg_1",
    triggerName: "issues",
    revision: 2,
    eventId: "evt_1",
    eventType: "github.issue",
    subject: "81",
    receivedAt: 1000,
  });
  expect(span).toEqual({
    name: "process github.issue",
    time: 1000,
    attributes: {
      "cloudevents.event_id": "evt_1",
      "cloudevents.event_source": "github",
      "cloudevents.event_type": "github.issue",
      "cloudevents.event_subject": "81",
      "foundry.project.id": "proj_demo",
      "foundry.trigger.id": "trg_1",
      "foundry.trigger.name": "issues",
      "foundry.trigger.revision": 2,
      "foundry.firing.id": "fire_1",
    },
  });
  // A clock that moves backwards never produces a negative duration.
  expect(actionSpan("fire_1", "create task", 50, 40, true, { "foundry.task.key": "XX-1" })).toEqual({
    name: "create task",
    start: 50,
    end: 50,
    ok: true,
    attributes: { "foundry.firing.id": "fire_1", "foundry.task.key": "XX-1" },
  });
});

it("trims labels and rejects control and format characters", () => {
  expect(label(5).parse("  name ")).toBe("name");
  expect(label(5).safeParse("toolong").success).toBe(false);
  expect(label(5).safeParse("a‮b").success).toBe(false);
  expect(label(5).safeParse("   ").success).toBe(false);
  expect(withoutControls("a\nb​c")).toBe("a b c");
  expect(positiveId.safeParse("042").success).toBe(false);
  expect(positiveId.safeParse("42").success).toBe(true);
  expect(repositoryName.safeParse("get-bb/bb").success).toBe(true);
  for (const value of ["https://github.com/get-bb/bb", "get-bb/..", "get-bb", "-bad/repo"])
    expect(repositoryName.safeParse(value).success, value).toBe(false);
});
