// @vitest-environment happy-dom
import { installTestPluginRuntime, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { Trigger } from "../src/core/model";
import { queries } from "../src/ui/data/queries";
import { useCopy } from "../src/ui/shared/copy";
import { cursorItems, LoadMore, useCursorList } from "../src/ui/shared/cursor-list";
import { StatusBadge } from "../src/ui/shared/status-badge";
import { plural } from "../src/ui/shared/text";
import { stateOf, triggerStates, triggerTitle } from "../src/ui/triggers/trigger-state";

installTestPluginRuntime();

afterEach(() => {
  cleanup();
  queries.clear();
});

type Page = { items: string[]; nextCursor: string | null };

it("flattens loaded pages in order", () => {
  expect(cursorItems<Page>(undefined)).toEqual([]);
  expect(
    cursorItems<Page>([
      { items: ["a", "b"], nextCursor: "2" },
      { items: ["c"], nextCursor: null },
    ]),
  ).toEqual(["a", "b", "c"]);
});

it("requests the first page without a cursor and each later page with the previous cursor", async () => {
  const pages: Record<string, Page> = {
    first: { items: ["a", "b"], nextCursor: "c2" },
    c2: { items: ["c"], nextCursor: null },
  };
  const fetch = vi.fn(async ({ cursor }: { cursor?: string }) => {
    const page = pages[cursor ?? "first"];
    if (!page) throw new Error("Unexpected cursor");
    return page;
  });
  const { result } = renderHook(() => useCursorList({ queryKey: ["cursor-test"], fetch }));
  await waitFor(() => expect(result.current.items).toEqual(["a", "b"]));
  expect(fetch).toHaveBeenLastCalledWith({});
  expect(result.current.query.hasNextPage).toBe(true);

  await act(() => result.current.query.fetchNextPage());
  expect(fetch).toHaveBeenLastCalledWith({ cursor: "c2" });
  await waitFor(() => expect(result.current.items).toEqual(["a", "b", "c"]));
  expect(result.current.query.hasNextPage).toBe(false);
});

it("never requests a disabled list", () => {
  const fetch = vi.fn(() => Promise.resolve<Page>({ items: [], nextCursor: null }));
  const { result } = renderHook(() => useCursorList({ queryKey: ["cursor-off"], fetch, enabled: false }));
  expect(fetch).not.toHaveBeenCalled();
  expect(result.current.items).toEqual([]);
});

it("shows Load more only while another page exists and reports progress", () => {
  const fetchNextPage = vi.fn(() => Promise.resolve());
  const pager = { hasNextPage: true, isFetching: false, isFetchingNextPage: false, fetchNextPage };
  const { rerender } = render(<LoadMore query={pager} label="Load more tasks" />);
  fireEvent.click(screen.getByRole("button", { name: "Load more tasks" }));
  expect(fetchNextPage).toHaveBeenCalledOnce();

  rerender(<LoadMore query={{ ...pager, isFetching: true, isFetchingNextPage: true }} label="Load more tasks" />);
  expect(screen.getByRole("button", { name: "Loading…" })).toHaveProperty("disabled", true);

  rerender(<LoadMore query={{ ...pager, hasNextPage: false }} label="Load more tasks" />);
  expect(screen.queryByRole("button")).toBeNull();
});

function CopyButton({ text }: { text: string }) {
  const { status, copy } = useCopy();
  return (
    <>
      <button type="button" onClick={() => void copy(text, { copied: "Copied.", failed: "Copy failed." })}>
        Copy
      </button>
      <span role="status">{status}</span>
    </>
  );
}

it.each([
  [true, "Copied."],
  [false, "Copy failed."],
])("reports a copy that resolves %s", async (result, message) => {
  const slot = renderSlot(
    { component: CopyButton },
    { text: "trg_1" },
    { experimental_copyToClipboard: () => Promise.resolve(result) },
  );
  fireEvent.click(slot.getByRole("button", { name: "Copy" }));
  expect(await slot.findByText(message)).toBeDefined();
  expect(slot.inspection.experimental_clipboardWrites).toEqual([{ text: "trg_1" }]);
});

it("reports a rejected copy as a failure", async () => {
  const slot = renderSlot(
    { component: CopyButton },
    { text: "trg_1" },
    { experimental_copyToClipboard: () => Promise.reject(new Error("denied")) },
  );
  fireEvent.click(slot.getByRole("button", { name: "Copy" }));
  expect(await slot.findByText("Copy failed.")).toBeDefined();
});

it("labels each trigger state with words and a tone", () => {
  const trigger: Trigger = {
    id: "trg_1",
    projectId: "proj_demo",
    name: "watch",
    revision: 1,
    enabled: true,
    type: "bb.thread.created",
    config: {},
  };
  expect(stateOf(trigger, false)).toBe("enabled");
  expect(stateOf(trigger, true)).toBe("paused");
  expect(stateOf({ ...trigger, enabled: false }, true)).toBe("disabled");
  expect(stateOf({ ...trigger, archived: true }, true)).toBe("archived");
  expect(triggerStates.enabled).toMatchObject({ tone: "ready", label: "Enabled" });
  expect(triggerStates.paused).toMatchObject({ tone: "attention", label: "Paused" });
  expect(triggerTitle({ name: "watch", displayName: "Watch tasks" })).toBe("Watch tasks");
  expect(triggerTitle({ name: "watch" })).toBe("watch");

  render(<StatusBadge {...triggerStates.paused} data-health="x" />);
  const badge = screen.getByText("Paused").closest(".trg-readiness");
  expect(badge?.getAttribute("data-tone")).toBe("attention");
  expect(badge?.getAttribute("data-health")).toBe("x");
});

it("pairs a count with the singular or plural noun", () => {
  expect(plural(1, "plugin")).toBe("1 plugin");
  expect(plural(0, "plugin")).toBe("0 plugins");
  expect(plural(3, "match", "matches")).toBe("3 matches");
  expect(plural(1, "task awaits", "tasks await")).toBe("1 task awaits");
});
