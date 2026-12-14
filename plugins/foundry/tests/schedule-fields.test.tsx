// @vitest-environment happy-dom
import { installTestPluginRuntime, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { managementContract } from "../src/management-contract";
import { queries } from "../src/ui/data/queries";
import { localZone } from "../src/ui/schedule/zones";
import { previewDelay, useSchedulePreview } from "../src/ui/schedule/use-schedule-preview";
import { ScheduleFields } from "../src/ui/schedule/schedule-fields";
import { SchedulePreview, ScheduleTimes } from "../src/ui/schedule/schedule-preview";
import { scheduleText } from "../src/ui/schedule/cron";

// The zone search uses the shared picker, which draws host icons.
installTestPluginRuntime();

afterEach(() => {
  cleanup();
  queries.clear();
  vi.restoreAllMocks();
});

function mountFields(initial: Record<string, string>, invalid = new Set<string>()) {
  const onChange = vi.fn<(values: Record<string, string>) => void>();
  function Fields() {
    const [values, setValues] = useState(initial);
    return (
      <ScheduleFields
        values={values}
        onChange={(next) => {
          onChange(next);
          setValues(next);
        }}
        invalid={invalid}
        disabled={false}
      />
    );
  }
  render(<Fields />);
  return onChange;
}

function change(control: HTMLElement, value: string) {
  fireEvent.change(control, { target: { value } });
}

/** The zone search, opening the device-zone disclosure first when the value is this device's zone. */
const zoneBox = () => {
  const disclosure = screen.queryByRole("button", { name: "Change time zone" });
  if (disclosure) fireEvent.click(disclosure);
  return screen.getByRole<HTMLInputElement>("combobox", { name: "Time zone" });
};

function deviceZone(timeZone: string) {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...new Intl.DateTimeFormat("en", { timeZone: "UTC" }).resolvedOptions(),
    timeZone,
  });
}

it("displays the form defaults and writes daily, weekdays and weekly presets", () => {
  const onChange = mountFields({ cron: "0 9 * * 1", timeZone: "UTC" });
  const schedule = screen.getByRole("group", { name: "Recurring schedule" });
  const repeat = within(screen.getByRole("group", { name: "Repeat" }));
  const day = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });
  const time = screen.getByLabelText<HTMLInputElement>("Time of day");
  expect(schedule).toBeDefined();
  expect(repeat.getByRole<HTMLInputElement>("radio", { name: "Weekly" }).checked).toBe(true);
  expect(repeat.getAllByRole("radio").map((radio) => radio.getAttribute("value"))).toEqual([
    "daily",
    "weekdays",
    "weekly",
    "custom",
  ]);
  expect(within(screen.getByRole("group", { name: "Day of week" })).getAllByRole("radio")).toHaveLength(7);
  expect(day("Monday").checked).toBe(true);
  expect(time.value).toBe("09:00");
  expect(onChange).not.toHaveBeenCalled();

  fireEvent.click(day("Thursday"));
  change(time, "17:05");
  expect(onChange).toHaveBeenLastCalledWith({ cron: "5 17 * * 4", timeZone: "UTC" });
  fireEvent.click(repeat.getByRole("radio", { name: "Daily" }));
  expect(onChange).toHaveBeenLastCalledWith({ cron: "5 17 * * *", timeZone: "UTC" });
  expect(screen.queryByRole("group", { name: "Day of week" })).toBeNull();
  fireEvent.click(repeat.getByRole("radio", { name: "Weekdays" }));
  expect(onChange).toHaveBeenLastCalledWith({ cron: "5 17 * * 1-5", timeZone: "UTC" });
  fireEvent.click(repeat.getByRole("radio", { name: "Weekly" }));
  expect(onChange).toHaveBeenLastCalledWith({ cron: "5 17 * * 4", timeZone: "UTC" });
});

it("keeps the selected weekday when a cleared time is re-entered", () => {
  const onChange = mountFields({ cron: "30 8 * * 6", timeZone: "UTC" });
  const time = screen.getByLabelText<HTMLInputElement>("Time of day");
  change(time, "");
  expect(time.value).toBe("");
  expect(onChange).toHaveBeenLastCalledWith({ cron: "", timeZone: "UTC" });
  change(time, "00:00");
  expect(onChange).toHaveBeenLastCalledWith({ cron: "0 0 * * 6", timeZone: "UTC" });
});

it("switches between a recognized preset and Custom without rewriting its expression", () => {
  const cron = " 05\t17 * * FRI ";
  const onChange = mountFields({ cron, timeZone: "UTC" });
  expect(screen.getByRole<HTMLInputElement>("radio", { name: "Friday" }).checked).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: "Custom" }));
  expect(screen.getByLabelText<HTMLInputElement>("Cron expression").value).toBe(cron);
  fireEvent.click(screen.getByRole("radio", { name: "Weekly" }));
  expect(screen.getByRole<HTMLInputElement>("radio", { name: "Friday" }).checked).toBe(true);
  expect(onChange).not.toHaveBeenCalled();
});

it("searches and commits zones from one keyboard combobox while keeping custom cron exact", () => {
  const cron = "  */15  2-4 * * MON,THU  ";
  const onChange = mountFields({ cron, timeZone: "UTC", extra: "retained" });
  expect(screen.getByRole<HTMLInputElement>("radio", { name: "Custom" }).checked).toBe(true);
  const expression = screen.getByRole<HTMLInputElement>("textbox", { name: "Cron expression" });
  expect(expression.value).toBe(cron);
  expect(screen.queryByRole("searchbox")).toBeNull();

  const zone = zoneBox();
  expect(zone.value).toBe("UTC");
  expect(zone.getAttribute("aria-expanded")).toBe("false");
  change(zone, "Does not exist");
  expect(zone.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("status").textContent).toBe("No matching time zones.");
  change(zone, "new york");
  const list = within(screen.getByRole("listbox", { name: "Time zones" }));
  expect(list.getByRole("option", { name: /^America\/New_York/ })).toBeDefined();
  expect(list.queryByRole("option", { name: /^America\/Chicago/ })).toBeNull();
  expect(zone.getAttribute("aria-activedescendant")).toBe(list.getAllByRole("option")[0]?.id);
  expect(onChange).not.toHaveBeenCalled();

  expect(fireEvent.keyDown(zone, { key: "Enter" })).toBe(false);
  expect(onChange).toHaveBeenLastCalledWith({ cron, timeZone: "America/New_York", extra: "retained" });
  expect(zone.value).toBe("America/New_York");
  expect(zone.getAttribute("aria-expanded")).toBe("false");

  change(expression, "0 9 * * 1");
  expect(onChange).toHaveBeenLastCalledWith({ cron: "0 9 * * 1", timeZone: "America/New_York", extra: "retained" });
  expect(document.body.contains(expression)).toBe(true);
});

it("moves with arrows, restores on Escape, never submits the form and commits an exact typed zone", () => {
  const onChange = mountFields({ cron: "0 9 * * 1", timeZone: "Europe/Paris" });
  const zone = zoneBox();
  fireEvent.keyDown(zone, { key: "ArrowDown" });
  const options = () => within(screen.getByRole("listbox")).getAllByRole("option");
  const active = () => document.getElementById(zone.getAttribute("aria-activedescendant") ?? "");
  expect(active()?.getAttribute("aria-selected")).toBe("true");
  expect(active()?.textContent).toContain("Europe/Paris");
  fireEvent.keyDown(zone, { key: "ArrowDown" });
  expect(active()?.textContent).not.toContain("Europe/Paris");
  change(zone, "tokyo");
  expect(options()).toHaveLength(1);
  fireEvent.keyDown(zone, { key: "Escape" });
  expect(zone.value).toBe("Europe/Paris");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(onChange).not.toHaveBeenCalled();

  const submit = vi.fn();
  zone.form?.addEventListener("submit", submit);
  expect(fireEvent.keyDown(zone, { key: "Enter" })).toBe(false);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.blur(zone);

  change(zone, "asia/tokyo");
  expect(onChange).toHaveBeenLastCalledWith({ cron: "0 9 * * 1", timeZone: "Asia/Tokyo" });
  fireEvent.blur(zone);
  expect(zone.value).toBe("Asia/Tokyo");
});

it("offers this device's zone first and preserves UTC and unknown saved values", () => {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...new Intl.DateTimeFormat("en", { timeZone: "UTC" }).resolvedOptions(),
    timeZone: "Asia/Kathmandu",
  });
  expect(localZone()).toBe("Asia/Kathmandu");
  const onChange = mountFields({ cron: "0 9 * * 1", timeZone: "Mars/Olympus" });
  const zone = zoneBox();
  expect(zone.value).toBe("Mars/Olympus");
  fireEvent.click(zone);
  const names = within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .slice(0, 3)
    .map((option) => option.textContent);
  expect(names[0]).toMatch(/^Mars\/Olympus.*Saved value/);
  expect(names[1]).toMatch(/^Asia\/Kathmandu.*This device/);
  expect(names[2]).toMatch(/^UTC/);
  expect(onChange).not.toHaveBeenCalled();
});

it("shows this device's zone as a quiet default and opens the search on request", () => {
  deviceZone("Asia/Kathmandu");
  const onChange = mountFields({ cron: "0 9 * * 1", timeZone: "Asia/Kathmandu" });
  expect(screen.queryByRole("combobox", { name: "Time zone" })).toBeNull();
  expect(screen.getByText("Asia/Kathmandu").closest("p")?.textContent).toContain("This device");
  const disclosure = screen.getByRole("button", { name: "Change time zone" });
  expect(disclosure.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(disclosure);
  const zone = screen.getByRole<HTMLInputElement>("combobox", { name: "Time zone" });
  expect(document.activeElement).toBe(zone);
  expect(zone.value).toBe("Asia/Kathmandu");
  change(zone, "europe/paris");
  expect(onChange).toHaveBeenLastCalledWith({ cron: "0 9 * * 1", timeZone: "Europe/Paris" });
  change(zone, "asia/kathmandu");
  fireEvent.blur(zone);
  // Once opened, the search stays open even when the device zone is chosen again.
  expect(screen.getByRole("combobox", { name: "Time zone" })).toBe(zone);
});

it("opens the zone search at once for another zone or an invalid device zone", () => {
  deviceZone("Asia/Kathmandu");
  mountFields({ cron: "0 9 * * 1", timeZone: "Europe/Paris" });
  expect(screen.queryByRole("button", { name: "Change time zone" })).toBeNull();
  cleanup();
  render(
    <ScheduleFields
      values={{ cron: "0 9 * * 1", timeZone: "Asia/Kathmandu" }}
      onChange={vi.fn()}
      invalid={new Set(["timeZone"])}
      disabled={false}
    />,
  );
  expect(screen.getByRole("combobox", { description: "Select a valid IANA time zone." })).toBeDefined();
});

it("summarizes presets in words and falls back for custom expressions", () => {
  expect(scheduleText("0 9 * * 1")).toMatch(/^Every Monday at 0?9:00/);
  expect(scheduleText("5 17 * * *")).toMatch(/^Every day at (5:05|17:05)/);
  expect(scheduleText("0 8 * * 1-5")).toMatch(/^Weekdays at 0?8:00/);
  expect(scheduleText("*/15 2-4 * * MON,THU")).toBe("Custom schedule");
  expect(scheduleText("  ")).toBe("Schedule");
});

it.each([
  ["Etc/UTC", "UTC"],
  ["+05:30", "UTC"],
  ["", "UTC"],
  ["America/Denver", "America/Denver"],
])("maps a reported %s device zone to %s", (reported, expected) => {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...new Intl.DateTimeFormat("en", { timeZone: "UTC" }).resolvedOptions(),
    timeZone: reported,
  });
  expect(localZone()).toBe(expected);
});

it("associates invalid saved input with the appropriate instructions and disables the group", () => {
  const props = {
    values: { cron: "0 25 * * 1", timeZone: "Mars/Olympus" },
    onChange: vi.fn(),
    invalid: new Set(["cron", "timeZone"]),
  };
  const { rerender } = render(<ScheduleFields {...props} disabled={false} />);
  const cron = screen.getByRole<HTMLInputElement>("textbox", { name: "Cron expression" });
  const zone = zoneBox();
  expect(cron.value).toBe(props.values.cron);
  expect(zone.value).toBe(props.values.timeZone);
  expect(cron.getAttribute("aria-invalid")).toBe("true");
  expect(zone.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("textbox", { description: "Enter a valid five-field cron expression." })).toBe(cron);
  expect(screen.getByRole("combobox", { description: "Select a valid IANA time zone." })).toBe(zone);
  expect(props.onChange).not.toHaveBeenCalled();
  rerender(<ScheduleFields {...props} disabled />);
  expect(screen.getByRole<HTMLFieldSetElement>("group", { name: "Recurring schedule" }).disabled).toBe(true);
});

const runs = (hour: number) =>
  Array.from({ length: 5 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + 7 * i, hour)).toISOString());

const previewContract = { "manage.nextRuns": managementContract["manage.nextRuns"] };

function mountPreview(
  nextRuns: (input: { cron: string; timeZone: string }) => string[] | Promise<string[]>,
  enabled = true,
) {
  function Harness() {
    const [values, setValues] = useState<Record<string, string>>({ cron: "0 9 * * 1", timeZone: "UTC" });
    const preview = useSchedulePreview(values, enabled);
    return (
      <>
        <ScheduleFields values={values} onChange={setValues} invalid={new Set()} disabled={false} />
        <SchedulePreview preview={preview} timeZone={values["timeZone"] ?? "UTC"} />
        <output data-testid="ready">{preview.data ? "ready" : "stale"}</output>
      </>
    );
  }
  return renderSlot<object, typeof previewContract>(
    { component: Harness },
    {},
    {
      experimental_rpcContract: previewContract,
      rpc: { "manage.nextRuns": nextRuns },
    },
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, previewDelay + 50));

it("previews once per settled change, clears stale runs at once and refetches when reverting", async () => {
  const slot = mountPreview(({ cron }) => runs(cron.startsWith("0 9") ? 9 : 10));
  expect(slot.getByTestId("ready").textContent).toBe("stale");
  expect(slot.inspection.rpcCalls).toHaveLength(0);
  expect((await slot.findByText("Next run")).tagName).toBe("P");
  fireEvent.click(slot.getByRole("button", { name: "Show next five runs", expanded: false }));
  expect(slot.getByRole("table", { name: "Next five runs" })).toBeDefined();
  expect(slot.inspection.rpcCalls).toEqual([
    { method: "manage.nextRuns", input: { cron: "0 9 * * 1", timeZone: "UTC" } },
  ]);

  const time = slot.getByLabelText("Time of day");
  change(time, "10:00");
  expect(slot.getByTestId("ready").textContent).toBe("stale");
  expect(slot.queryByText("Next run")).toBeNull();
  change(time, "10:30");
  change(time, "09:00");
  expect(slot.getByTestId("ready").textContent).toBe("stale");
  expect(slot.getByText("Updating preview…")).toBeDefined();
  await act(settle);
  await waitFor(() => expect(slot.getByTestId("ready").textContent).toBe("ready"));
  expect(slot.inspection.rpcCalls).toHaveLength(2);
  expect(slot.inspection.rpcCalls[1]).toEqual({
    method: "manage.nextRuns",
    input: { cron: "0 9 * * 1", timeZone: "UTC" },
  });

  await act(settle);
  expect(slot.inspection.rpcCalls).toHaveLength(2);
});

it("trims the request, skips incomplete input and offers Retry after a failure", async () => {
  let fail = true;
  const slot = mountPreview(() => {
    if (fail) throw new Error("unavailable");
    return runs(9);
  });
  await slot.findByText("Could not preview schedule.");
  expect(slot.getByTestId("ready").textContent).toBe("stale");
  fail = false;
  fireEvent.click(slot.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(slot.getByTestId("ready").textContent).toBe("ready"));
  expect(slot.queryByText("Could not preview schedule.")).toBeNull();
  expect(slot.inspection.rpcCalls).toHaveLength(2);

  fireEvent.click(slot.getByRole("radio", { name: "Custom" }));
  change(slot.getByLabelText("Cron expression"), "   ");
  expect(slot.getByText("Choose a time and time zone to preview runs.")).toBeDefined();
  await act(settle);
  expect(slot.inspection.rpcCalls).toHaveLength(2);
  change(slot.getByLabelText("Cron expression"), "  */5 * * * *  ");
  await waitFor(() => expect(slot.inspection.rpcCalls).toHaveLength(3));
  expect(slot.inspection.rpcCalls[2]?.input).toEqual({ cron: "*/5 * * * *", timeZone: "UTC" });
});

it("sends nothing while disabled", async () => {
  const slot = mountPreview(() => runs(9), false);
  await act(settle);
  expect(slot.inspection.rpcCalls).toHaveLength(0);
  expect(slot.getByText("Choose a time and time zone to preview runs.")).toBeDefined();
});

it("previews five exact instants in the chosen zone and UTC across midnight and a DST change", () => {
  const times = [
    "2026-03-08T04:30:00.000Z",
    "2026-03-08T07:30:00.000Z",
    "2026-03-09T07:30:00.000Z",
    "2026-03-10T07:30:00.000Z",
    "2026-03-11T07:30:00.000Z",
    "2026-03-12T07:30:00.000Z",
  ];
  const timeZone = "America/New_York";
  render(<ScheduleTimes times={times} timeZone={timeZone} />);
  const table = within(screen.getByRole("table", { name: "Next five runs" }));
  expect(table.getByRole("columnheader", { name: `Local time (${timeZone})` })).toBeDefined();
  expect(table.getByRole("columnheader", { name: "UTC" })).toBeDefined();
  expect(table.getAllByRole("row")).toHaveLength(6);
  expect(table.getAllByRole("time").map((time) => time.getAttribute("datetime"))).toEqual(
    times.slice(0, 5).flatMap((time) => [time, time]),
  );
  const cells = table.getAllByRole("cell");
  const wallTime = new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  expect(cells[0]?.textContent).toContain(wallTime.format(new Date("2026-03-07T23:30:00Z")));
  expect(cells[1]?.textContent).toContain(wallTime.format(new Date("2026-03-08T04:30:00Z")));
  expect(cells[2]?.textContent).toContain(wallTime.format(new Date("2026-03-08T03:30:00Z")));
});

it("keeps UTC available with an invalid zone and handles an invalid timestamp", () => {
  render(<ScheduleTimes times={["not a date", "2026-03-08T04:30:00.000Z"]} timeZone="Mars/Olympus" />);
  expect(screen.getByText("Local time is unavailable for this time zone.")).toBeDefined();
  expect(screen.getByRole("cell", { name: "Run time unavailable." })).toBeDefined();
  expect(screen.getByRole("time").getAttribute("datetime")).toBe("2026-03-08T04:30:00.000Z");
});

it("shows the next run in the schedule zone with a UTC fallback", () => {
  const preview = { data: runs(9), error: null, state: "ready", retry: vi.fn() } as const;
  const { rerender } = render(
    <SchedulePreview preview={{ ...preview, data: [...preview.data] }} timeZone="Asia/Tokyo" />,
  );
  const next = screen.getByText("Next run").querySelector("time");
  expect(next?.getAttribute("dateTime")).toBe(preview.data[0]);
  expect(next?.textContent).toContain(
    new Intl.DateTimeFormat(undefined, {
      timeZone: "Asia/Tokyo",
      hour: "numeric",
      minute: "2-digit",
    }).format(Date.parse(preview.data[0] ?? "")),
  );
  rerender(<SchedulePreview preview={{ ...preview, data: [...preview.data] }} timeZone="Mars/Olympus" />);
  expect(screen.getByText("Next run").querySelector("time")?.textContent).toContain("UTC");
});
