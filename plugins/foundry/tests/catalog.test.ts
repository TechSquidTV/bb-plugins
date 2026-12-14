import { expect, it } from "vite-plus/test";
import { catalog, catalogSchema, findEntry, listedCatalog, templatePin } from "../src/core/catalog";
import { sourceOf } from "../src/core/sources";
import { templateVariables, variableTokenPattern } from "../src/core/variables";
import { anyThread, codex, openLedger, project } from "./ledger-fixture";

const latestVersion = (id: string) =>
  Math.max(...catalog.filter((entry) => entry.id === id).map(({ version }) => version));

it("rejects unknown types, duplicates, executable fields and bad task suggestions", () => {
  const entry = findEntry({ id: "new-codex", version: 1 });
  const triage = findEntry({ id: "issue-triage", version: 1 });
  if (!entry || !triage) throw new Error("Missing bundled template");
  for (const invalid of [
    [],
    [entry, entry],
    [triage, { ...triage, title: "Copy" }],
    [{ ...entry, version: 0 }],
    [{ ...entry, type: "shell" }],
    [{ ...entry, grants: ["consumer"] }],
    [{ ...entry, run: "command" }],
    [{ ...entry, defaults: { enabled: true } }],
    [{ ...entry, listed: "no" }],
    [{ ...entry, requires: "" }],
    [{ ...triage, mode: "automatic" }],
    [{ ...triage, taskStatus: "in_review" }],
    [{ ...triage, taskTitle: " " }],
    [{ ...triage, taskTitle: "x".repeat(121) }],
    [{ ...triage, taskTitle: "Triage {{issueTitle}}" }],
    [{ ...triage, task: "In {{repositoryName}}" }],
    [{ ...triage, taskTitle: "Review {{task.key}}" }],
    [{ ...triage, taskTitle: "Triage {{ issueNumber }}" }],
    [{ ...triage, taskTitle: "Triage\n{{issue.number}}" }],
    [{ ...triage, task: "Triage {{issueNumber}" }],
    [{ ...triage, task: "Triage {{issue_number}}" }],
    [{ ...entry, taskTitle: "Thread {{issue.id}}" }],
  ])
    expect(catalogSchema.safeParse(invalid).success).toBe(false);
  expect(catalogSchema.safeParse([entry, triage, { ...triage, version: triage.version + 1 }]).success).toBe(true);
  expect(templatePin.safeParse(entry).success).toBe(false);
});

it("ships only defaults that are valid conditions for their source", () => {
  for (const entry of catalog) {
    expect(sourceOf(entry.type).config.partial().safeParse(entry.defaults).success).toBe(true);
    expect(findEntry(entry)).toEqual(entry);
    expect(findEntry({ id: entry.id, version: latestVersion(entry.id) + 1 })).toBeUndefined();
  }
  expect(findEntry({ id: "unlisted", version: 1 })).toBeUndefined();
});

it("ships one initial version of every template", () => {
  const ids = catalog.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const entry of catalog) expect(entry.version).toBe(1);
});

it("lists only the latest version of each listed template", () => {
  const ids = listedCatalog.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const entry of listedCatalog) {
    expect(entry.version).toBe(latestVersion(entry.id));
    expect(entry.listed).not.toBe(false);
  }
  for (const entry of catalog) {
    if (entry.listed !== false && entry.version === latestVersion(entry.id)) expect(listedCatalog).toContain(entry);
  }
  expect(listedCatalog.map(({ type }) => type)).not.toContain(undefined);
});

it("keeps every pinned thread variant reachable while listing one thread card", () => {
  for (const id of ["new-thread", "new-codex", "new-claude-code", "child-threads", "root-threads"]) {
    expect(findEntry({ id, version: latestVersion(id) })?.type).toBe("bb.thread.created");
  }
  expect(listedCatalog.filter(({ type }) => type === "bb.thread.created").map(({ id }) => id)).toEqual(["new-thread"]);
  expect(listedCatalog.length).toBeLessThan(catalog.length);
});

it("gives every listed template a complete suggested task", () => {
  for (const entry of listedCatalog) {
    expect(entry.task?.length).toBeGreaterThan(40);
    expect(entry.taskTitle).toBeDefined();
    expect(["backlog", "todo"]).toContain(entry.taskStatus);
    expect(Object.keys(entry)).not.toContain("mode");
    const allowed = templateVariables(entry.type).map(({ key }) => key);
    for (const text of [entry.task ?? "", entry.taskTitle ?? ""]) {
      for (const [, name] of text.matchAll(variableTokenPattern)) expect(allowed).toContain(name);
      expect(text.replace(variableTokenPattern, "")).not.toMatch(/[{}]/);
      expect(text).not.toMatch(/\b(dispatch|automatically)\b/i);
    }
    expect(entry.summary).toMatch(/task/);
    expect(entry.summary).not.toMatch(/webhook|callback|delivery/i);
  }
  expect(findEntry({ id: "issue-triage", version: 1 })).toMatchObject({
    taskTitle: "Triage GitHub issue #{{issue.number}}",
    taskStatus: "todo",
    requires: "GitHub repository webhook",
  });
  expect(findEntry({ id: "sentry-created", version: 1 })?.taskTitle).toBe("Investigate Sentry issue {{issue.id}}");
  expect(findEntry({ id: "task-in-review", version: 1 })?.taskTitle).toBe("Review {{task.key}}");
});

it("notes that task lifecycle templates wait for Tasks and keeps schedule defaults", () => {
  const tasks = listedCatalog.filter(({ type }) => type === "bb.task.changed");
  expect(tasks.map(({ id, defaults }) => [id, defaults])).toEqual([
    ["task-created", { change: "created" }],
    ["task-in-review", { change: "status", status: "in_review" }],
    ["task-todo", { change: "status", status: "todo" }],
  ]);
  for (const entry of catalog.filter(({ type }) => type === "bb.task.changed"))
    expect(entry.requires).toBe("Records nothing until the Tasks plugin sends task changes");
  expect(
    ["daily-triage", "weekly-backlog", "weekly-maintenance"].map((id) => findEntry({ id, version: 1 })?.defaults),
  ).toEqual([
    { cron: "0 9 * * 1-5", timeZone: "UTC" },
    { cron: "0 10 * * 1", timeZone: "UTC" },
    { cron: "0 9 * * 1", timeZone: "UTC" },
  ]);
  for (const { task } of catalog) if (task) expect(task).not.toMatch(/\b(dispatch|automatically)\b/i);
});

it("records template origins without replacing them on collision, edit, reopen or failed discard", () => {
  const { db, ledger } = openLedger();
  const pin = { id: "retired-template", version: 7 };
  const draft = ledger.create(project, "saved", codex, { idempotent: true, template: pin }).trigger;
  const manual = ledger.create(project, "manual", anyThread, { idempotent: true }).trigger;
  expect(ledger.templateOrigin(draft.id)).toEqual(pin);
  expect(ledger.templateOrigin(manual.id)).toBeNull();
  expect(ledger.create(project, manual.name, anyThread, { idempotent: true, template: pin }).trigger).toEqual(manual);
  expect(ledger.templateOrigin(manual.id)).toBeNull();

  const edited = ledger.edit(project, draft.id, 1, anyThread);
  const { ledger: reopened } = openLedger(db.serialize());
  expect(reopened.get(project, draft.id)).toEqual(edited);
  expect(reopened.templateOrigin(draft.id)).toEqual(pin);
  reopened.discard(project, draft.id, 2);
  expect(reopened.templateOrigin(draft.id)).toBeNull();
});
