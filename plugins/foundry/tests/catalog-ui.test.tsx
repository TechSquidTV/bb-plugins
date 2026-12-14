// @vitest-environment happy-dom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { catalog, listedCatalog, type CatalogEntry } from "../src/core/catalog";
import { hookFixtures } from "./webhook-fixture";
import { managementContract } from "../src/management-contract";
import { managementHandlers } from "./rpc";
import type { ProviderHealth } from "../src/core/webhooks";
import { Catalog } from "../src/ui/catalog/catalog";
import { ConnectionHealth, healthState } from "../src/ui/webhooks/health";
import { queries, useRealtimeRefresh } from "../src/ui/data/queries";

afterEach(() => {
  cleanup();
  queries.clear();
});

const verifiedAt = "2026-12-12T10:00:00.000Z";
const none: ProviderHealth = { configured: true, lastVerifiedAt: null, lastErrorAt: null };
const lead = ["Triage new issues", "Investigate new Sentry issues", "Weekly dependency updates"];

function renderCatalog() {
  const onUse = vi.fn<(entry: CatalogEntry) => void>();
  const slot = renderSlot<{ onUse: typeof onUse }, typeof managementContract>(
    { component: Catalog },
    { onUse },
    { experimental_rpcContract: managementContract, rpc: managementHandlers({}) },
  );
  return { slot, onUse };
}

const cardOf = (slot: ReturnType<typeof renderCatalog>["slot"], title: string) => {
  const card = slot.getByRole("heading", { level: 3, name: title }).closest("li");
  if (!card) throw new Error("Missing catalog card");
  return within(card);
};
const titles = (slot: ReturnType<typeof renderCatalog>["slot"]) =>
  slot.getAllByRole("heading", { level: 3 }).map(({ textContent }) => textContent);
const useButtons = (slot: ReturnType<typeof renderCatalog>["slot"]) =>
  slot.queryAllByRole("button", { name: /^Use template/ });

it("shows every listed template once in a flat gallery and offers a draft for each", async () => {
  const { slot, onUse } = renderCatalog();
  expect(slot.queryAllByRole("heading", { level: 2 })).toHaveLength(0);
  expect(slot.queryByRole("region")).toBeNull();
  const list = slot.getByRole("list", { name: "Trigger templates" });
  expect(
    within(list)
      .getAllByRole("heading", { level: 3 })
      .slice(0, 3)
      .map(({ textContent }) => textContent),
  ).toEqual(lead);
  expect(slot.queryByText("Recorded match")).toBeNull();
  // Every listed template appears exactly once.
  expect([...titles(slot)].sort()).toEqual(listedCatalog.map(({ title }) => title).sort());
  expect(useButtons(slot)).toHaveLength(listedCatalog.length);
  expect(slot.queryByText(/^v\d+$/)).toBeNull();
  expect(slot.getByText(/opens as a disabled draft/)).toBeDefined();
  expect(slot.queryByText(/webhook \(|callback|Missed ticks/i)).toBeNull();

  for (const entry of listedCatalog) {
    const card = cardOf(slot, entry.title);
    expect(card.getByText(entry.summary)).toBeDefined();
    const button = card.getByRole("button", { name: /^Use template/ });
    expect(button.getAttribute("data-template-id")).toBe(entry.id);
    expect(button.getAttribute("data-entry")).toBe(entry.id);
    // One button per card: the whole card is its target.
    expect(card.getAllByRole("button", { name: /^Use template/ })).toHaveLength(1);
    fireEvent.click(button);
    expect(onUse).toHaveBeenCalledExactlyOnceWith(entry);
    onUse.mockClear();
  }
  expect(slot.inspection.rpcCalls).toHaveLength(0);
  expect(slot.inspection.sdkCalls).toHaveLength(0);
  expect(slot.inspection.navigateCalls).toHaveLength(0);
});

it("leaves prerequisites and webhook health to the draft", () => {
  const { slot } = renderCatalog();
  expect(slot.queryByText(/setup needed|Waiting for|Needs|Requires|Records nothing|Delivery failed/)).toBeNull();
  expect(slot.queryByRole("button", { name: /^Set up|^Open settings/ })).toBeNull();
  expect(slot.container.querySelector("[data-health]")).toBeNull();
  expect(slot.inspection.rpcCalls).toHaveLength(0);
});

it("shows each card as a one-line event to task flow with its initial status", () => {
  const { slot } = renderCatalog();
  const triage = cardOf(slot, "Triage new issues");
  const flow = within(triage.getByRole("list", { name: "Event to task" }));
  expect(flow.getByText("GitHub issue opened")).toBeDefined();
  expect(flow.getByText("To do task")).toBeDefined();
  expect(flow.getByText("Run with agent")).toBeDefined();
  // The suggested task title is reviewed in the draft, not on the card.
  expect(triage.queryByText(/Triage GitHub issue/)).toBeNull();
  expect(slot.container.querySelector("var")).toBeNull();
  expect(slot.container.textContent).not.toMatch(/\{\{|\}\}/);
  const resolved = cardOf(slot, "Verify resolved Sentry issues");
  expect(resolved.getByText("Sentry issue resolved")).toBeDefined();
  expect(resolved.getByText("Backlog task")).toBeDefined();
  expect(cardOf(slot, "Review tasks in review").getByText("Task moved to In review")).toBeDefined();
  expect(cardOf(slot, "Daily task triage").getByText("Schedule")).toBeDefined();
  const thread = cardOf(slot, "Review new threads");
  expect(thread.getByText(/thread created/i)).toBeDefined();
  expect(thread.getByText("Backlog task")).toBeDefined();
  expect(thread.queryByText("Run with agent")).toBeNull();
  expect(thread.queryByText(/Requires|Needs|setup needed|Records nothing/)).toBeNull();
});

it("shows one flexible thread card and keeps pinned variants out of the cards", () => {
  const { slot } = renderCatalog();
  expect(slot.getAllByRole("heading", { level: 3, name: "Review new threads" })).toHaveLength(1);
  for (const hidden of catalog.filter(({ listed }) => listed === false)) {
    expect(slot.queryByRole("heading", { level: 3, name: hidden.title })).toBeNull();
  }
});

it("filters by source namespace dropdown and combines the filter with search", () => {
  const { slot } = renderCatalog();
  const filter = slot.getByRole("combobox", { name: "Filter by source" });
  expect(
    within(filter)
      .getAllByRole("option")
      .map(({ textContent }) => textContent),
  ).toEqual(["All sources", "GitHub", "Sentry", "BB Tasks", "Custom webhook", "Schedule", "BB threads"]);
  expect(filter).toHaveProperty("value", "");

  // Built-in threads stay distinct from the Tasks integration.
  fireEvent.change(filter, { target: { value: "bb" } });
  expect([...titles(slot)].sort()).toEqual(
    listedCatalog
      .filter(({ type }) => type.startsWith("bb.thread."))
      .map(({ title }) => title)
      .sort(),
  );

  fireEvent.change(filter, { target: { value: "sentry" } });
  expect(titles(slot)).toEqual(["Investigate new Sentry issues", "Verify resolved Sentry issues"]);
  fireEvent.change(slot.getByRole("searchbox", { name: "Search templates" }), { target: { value: "resolved" } });
  expect(titles(slot)).toEqual(["Verify resolved Sentry issues"]);
  fireEvent.change(slot.getByRole("searchbox", { name: "Search templates" }), { target: { value: "weekly" } });
  expect(slot.getByRole("status").textContent).toMatch(/no templates/i);
  fireEvent.click(slot.getByRole("button", { name: "Clear filters" }));
  expect(slot.getByRole("searchbox", { name: "Search templates" })).toHaveProperty("value", "");
  expect(filter).toHaveProperty("value", "");
  expect(useButtons(slot)).toHaveLength(listedCatalog.length);

  fireEvent.change(filter, { target: { value: "clock" } });
  expect(titles(slot)).toEqual(["Weekly dependency updates", "Daily task triage", "Weekly backlog review"]);
  fireEvent.change(filter, { target: { value: "" } });
  expect(useButtons(slot)).toHaveLength(listedCatalog.length);
});

it("searches locally by source, title, summary, task and prerequisite", () => {
  const { slot, onUse } = renderCatalog();
  const input = slot.getByRole("searchbox", { name: "Search templates" });
  const search = (value: string) => fireEvent.change(input, { target: { value } });
  search("  Thread   goal ");
  expect(useButtons(slot).map((button) => button.getAttribute("aria-label"))).toEqual([
    "Use template — Review new threads",
  ]);
  expect(slot.getByRole("heading", { level: 3, name: "Review new threads" })).toBeDefined();
  search("codex");
  expect(slot.getByRole("status").textContent).toMatch(/no templates/i);

  search("sEnTrY resolved");
  expect(titles(slot)).toEqual(["Verify resolved Sentry issues"]);
  search("internal integration");
  expect(titles(slot)).toEqual(["Investigate new Sentry issues", "Verify resolved Sentry issues"]);
  search("backlog task");
  expect(titles(slot)).toEqual([
    "Verify resolved Sentry issues",
    "Weekly backlog review",
    "Refine new tasks",
    "Review new threads",
  ]);

  search("no such entry");
  expect(slot.getByRole("status").textContent).toMatch(/no templates/i);
  expect(useButtons(slot)).toHaveLength(0);
  search("to do task weekly");
  expect(titles(slot)).toEqual(["Weekly dependency updates", "Weekly backlog review"]);
  search("");
  expect(useButtons(slot)).toHaveLength(listedCatalog.length);
  expect(onUse).not.toHaveBeenCalled();
});

it("ranks a missing secret, then a newer failure, then the last verified delivery", () => {
  const later = "2026-12-12T11:00:00.000Z";
  expect(healthState(undefined)).toEqual({ kind: "loading" });
  expect(healthState(undefined, true)).toEqual({ kind: "unavailable" });
  expect(healthState({ configured: true, lastVerifiedAt: verifiedAt, lastErrorAt: null }, true)).toEqual({
    kind: "stale",
    verifiedAt,
  });
  expect(healthState({ configured: false, lastVerifiedAt: verifiedAt, lastErrorAt: later })).toEqual({
    kind: "secret",
  });
  expect(healthState({ configured: true, lastVerifiedAt: verifiedAt, lastErrorAt: later })).toEqual({
    kind: "failing",
    at: later,
  });
  expect(healthState({ configured: true, lastVerifiedAt: null, lastErrorAt: later })).toEqual({
    kind: "failing",
    at: later,
  });
  expect(healthState({ configured: true, lastVerifiedAt: later, lastErrorAt: verifiedAt })).toEqual({
    kind: "verified",
    at: later,
  });
  expect(healthState(none)).toEqual({ kind: "waiting" });
});

function LiveConnectionHealth({ webhook }: { webhook: "github" }) {
  useRealtimeRefresh();
  return <ConnectionHealth webhook={webhook} />;
}

it("refetches stale queries on window focus and respects opt-outs", async () => {
  const counts = { stale: 0, optOut: 0, fresh: 0 };
  const observers = [
    new QueryObserver(queries, { queryKey: ["focus", "stale"], queryFn: () => ++counts.stale }),
    new QueryObserver(queries, {
      queryKey: ["focus", "optOut"],
      queryFn: () => ++counts.optOut,
      refetchOnWindowFocus: false,
    }),
    new QueryObserver(queries, { queryKey: ["focus", "fresh"], queryFn: () => ++counts.fresh, staleTime: Infinity }),
  ];
  const stops = observers.map((observer) => observer.subscribe(() => undefined));
  try {
    await vi.waitFor(() => expect(counts).toEqual({ stale: 1, optOut: 1, fresh: 1 }));
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(counts.stale).toBe(2));
    expect(counts).toEqual({ stale: 2, optOut: 1, fresh: 1 });
  } finally {
    for (const stop of stops) stop();
    queries.removeQueries({ queryKey: ["focus"] });
  }
});

it("shows unknown readiness until loaded and refreshes on realtime changes and focus without polling", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let resolve: (value: ReturnType<typeof hookFixtures>) => void = () => undefined;
    let calls = 0;
    const slot = renderSlot<{ webhook: "github" }, typeof managementContract>(
      { component: LiveConnectionHealth },
      { webhook: "github" },
      {
        experimental_rpcContract: managementContract,
        rpc: managementHandlers({
          "webhooks.list": () => {
            calls++;
            return calls === 1
              ? new Promise((done) => {
                  resolve = done;
                })
              : hookFixtures({ github: none, sentry: none });
          },
        }),
      },
    );
    expect(slot.getByRole("status").textContent).toBe("Checking…");
    expect(slot.queryByText(/Secret|Verified|Awaiting/)).toBeNull();
    await vi.waitFor(() => expect(calls).toBe(1));
    await act(async () => {
      resolve(hookFixtures({ github: { ...none, lastErrorAt: verifiedAt }, sentry: none }));
    });
    expect(await slot.findByText(/^Delivery failed/)).toBeDefined();
    expect(slot.container.querySelectorAll("[data-health]")).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    expect(calls).toBe(1);
    await slot.behavior.emitRealtime("changed", null);
    expect(await slot.findByText("Awaiting first event")).toBeDefined();
    expect(calls).toBe(2);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await vi.waitFor(() => expect(calls).toBe(3));
  } finally {
    vi.useRealTimers();
  }
});
