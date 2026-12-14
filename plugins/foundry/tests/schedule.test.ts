import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, it, onTestFinished, vi } from "vite-plus/test";
import { nextRuns, scheduleTick } from "../src/core/schedule";
import { startSchedules } from "../src/schedule";
import type { Schedule } from "../src/core/schedule";

const minute = 60_000;
const everyMinute = { projectId: "proj_demo", triggerId: "one", cron: "* * * * *", timeZone: "UTC" };

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function setup(now: string, ...schedules: Schedule[]) {
  vi.useFakeTimers({ now: new Date(now) });
  const { bb, harness } = createFakePluginHost({ pluginId: "foundry" });
  onTestFinished(() => harness.lifecycle.dispose());
  const load = vi.fn(() => schedules);
  const fire = vi.fn<(triggerId: string, instant: string) => void>();
  const refresh = startSchedules(bb, load, (schedule, instant) => fire(schedule.triggerId, instant.toISOString()));
  return { start: () => harness.behavior.runService("schedules"), refresh, load, fire, harness };
}

it("previews exactly five UTC instants strictly after the reference in the chosen zone", () => {
  const after = new Date("2026-01-01T03:15:00Z");
  expect(nextRuns({ cron: "0 9 * JAN MON-THU", timeZone: "Asia/Kathmandu" }, after)).toEqual([
    "2026-01-05T03:15:00.000Z",
    "2026-01-06T03:15:00.000Z",
    "2026-01-07T03:15:00.000Z",
    "2026-01-08T03:15:00.000Z",
    "2026-01-12T03:15:00.000Z",
  ]);
  expect(after.toISOString()).toBe("2026-01-01T03:15:00.000Z");
});

it.each([
  "",
  "@daily",
  "0 9 * *",
  "0 0 9 * * *",
  "60 * * * *",
  "*/0 * * * *",
  "0 0 31 2 *",
  "0 0 1 * MON",
  "H * * * *",
  "HHH * * * *",
  "0 9 ? * MON",
  "0 9 * * MON#2",
  "0 9\n* * *",
  `0${" ".repeat(120)}9 * * *`,
])("rejects invalid or extended cron %j", (cron) => {
  expect(() => nextRuns({ cron, timeZone: "UTC" }, new Date())).toThrow(/^invalid_schedule$/);
});

it.each(["", "Mars/Olympus", "+03:00", "UTC-2", "local", "PST", "ACT", "X".repeat(81)])(
  "rejects invalid or non-IANA time zone %j",
  (timeZone) => {
    expect(() => nextRuns({ cron: "* * * * *", timeZone }, new Date())).toThrow(/^invalid_schedule$/);
  },
);

it("rejects an invalid reference date", () => {
  expect(() => nextRuns(everyMinute, new Date(NaN))).toThrow(/^invalid_schedule$/);
});

it.each([
  {
    cron: "30 2 * * *",
    after: "2026-03-07T00:00:00Z",
    expected: ["2026-03-07T07:30:00.000Z", "2026-03-08T07:30:00.000Z", "2026-03-09T06:30:00.000Z"],
  },
  {
    cron: "*/15 2 * * *",
    after: "2026-03-08T06:59:00Z",
    expected: ["2026-03-08T07:00:00.000Z", "2026-03-08T07:15:00.000Z", "2026-03-08T07:30:00.000Z"],
  },
  {
    cron: "30 1 * * *",
    after: "2026-10-31T00:00:00Z",
    expected: ["2026-10-31T05:30:00.000Z", "2026-11-01T05:30:00.000Z", "2026-11-02T06:30:00.000Z"],
  },
])("fires at the previewed instants across DST from $after", ({ cron, after, expected }) => {
  const schedule = { ...everyMinute, timeZone: "America/New_York", cron };
  const { start, fire, load } = setup(after, schedule);
  const preview = nextRuns(schedule, new Date());
  expect(preview.slice(0, 3)).toEqual(expected);
  start();
  for (let i = 0; i < preview.length; i++) vi.advanceTimersToNextTimer();
  expect(fire.mock.calls).toEqual(preview.map((instant) => ["one", instant]));
  expect(load).toHaveBeenCalledTimes(1);
});

it.each([
  ["30 2 * * *", "2026-03-08T07:30:00.000Z"],
  ["*/15 2 * * *", "2026-03-08T07:15:00.000Z"],
])("preserves future shifted minutes after a spring restart for %s", async (cron, expected) => {
  const schedule = { ...everyMinute, timeZone: "America/New_York", cron };
  const { start, fire } = setup("2026-03-08T06:59:00Z", schedule);
  const continuous = nextRuns(schedule, new Date());
  const service = start();
  vi.advanceTimersByTime(2 * minute);
  service.controller.abort();
  await service.done;
  fire.mockClear();
  const future = continuous.filter((instant) => Date.parse(instant) > Date.now());
  expect(future[0]).toBe(expected);
  expect(nextRuns(schedule, new Date()).slice(0, future.length)).toEqual(future);
  start();
  vi.advanceTimersToNextTimer();
  expect(fire.mock.calls).toEqual([["one", expected]]);
});

it("rebuilds the shifted schedule after suspension without replaying missed minutes", () => {
  const { start, fire } = setup("2026-03-08T06:59:00Z", {
    ...everyMinute,
    timeZone: "America/New_York",
    cron: "*/15 2 * * *",
  });
  start();
  vi.setSystemTime(new Date("2026-03-08T07:01:00Z"));
  vi.advanceTimersByTime(14 * minute);
  expect(fire.mock.calls).toEqual([["one", "2026-03-08T07:15:00.000Z"]]);
});

it("arms only deadlines and retains unchanged timers across explicit configuration refreshes", async () => {
  const second = { ...everyMinute, triggerId: "two", cron: "*/5 * * * *" };
  const { start, refresh, load, fire } = setup("2026-01-01T00:00:12.345Z", everyMinute, second);
  const timeout = vi.spyOn(globalThis, "setTimeout");
  const interval = vi.spyOn(globalThis, "setInterval");
  refresh();
  expect(load).not.toHaveBeenCalled();
  const service = start();
  expect(timeout.mock.calls.map(([, delay]) => delay)).toEqual([47_655, 287_655]);
  vi.advanceTimersByTime(47_654);
  expect(fire).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledTimes(1);
  load.mockReturnValue([{ ...everyMinute }, { ...second, cron: "2 * * * *" }]);
  refresh();
  expect(timeout).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(2);
  vi.advanceTimersByTime(1);
  expect(fire.mock.calls).toEqual([["one", "2026-01-01T00:01:00.000Z"]]);
  load.mockReturnValue([{ ...second, cron: "2 * * * *" }]);
  refresh();
  vi.advanceTimersByTime(10 * minute);
  expect(fire.mock.calls).toEqual([
    ["one", "2026-01-01T00:01:00.000Z"],
    ["two", "2026-01-01T00:02:00.000Z"],
  ]);
  expect(load).toHaveBeenCalledTimes(3);
  expect(interval).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(1);
  service.controller.abort();
  refresh();
  expect(vi.getTimerCount()).toBe(0);
  expect(load).toHaveBeenCalledTimes(3);
  await service.done;
});

it("leaves an empty service idle and skips downtime on restart", async () => {
  const { start, refresh, load, fire } = setup("2026-01-01T00:00:00Z");
  const first = start();
  expect(vi.getTimerCount()).toBe(0);
  load.mockReturnValue([everyMinute]);
  refresh();
  vi.advanceTimersByTime(minute);
  first.controller.abort();
  await first.done;
  vi.advanceTimersByTime(6 * minute);
  start();
  vi.advanceTimersByTime(minute);
  expect(fire.mock.calls).toEqual([
    ["one", "2026-01-01T00:01:00.000Z"],
    ["one", "2026-01-01T00:08:00.000Z"],
  ]);
  load.mockReturnValue([]);
  refresh();
  expect(vi.getTimerCount()).toBe(0);
});

it("waits longer than Node's timer limit without early delivery or configuration reads", () => {
  const { start, fire, load } = setup("2026-01-01T00:00:00Z", { ...everyMinute, cron: "0 0 1 * *" });
  start();
  vi.advanceTimersByTime(31 * 24 * 60 * minute - 1);
  expect(fire).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(1);
  expect(fire.mock.calls).toEqual([["one", "2026-02-01T00:00:00.000Z"]]);
  expect(load).toHaveBeenCalledTimes(1);
});

it("does not rearm when capture changes the configuration or stops the service", async () => {
  const { start, refresh, load, fire } = setup("2026-01-01T00:00:00Z", everyMinute);
  const service = start();
  fire
    .mockImplementationOnce(() => {
      load.mockReturnValue([{ ...everyMinute, cron: "3 * * * *" }]);
      refresh();
    })
    .mockImplementationOnce(() => service.controller.abort());
  vi.advanceTimersByTime(5 * minute);
  await service.done;
  expect(fire.mock.calls).toEqual([
    ["one", "2026-01-01T00:01:00.000Z"],
    ["one", "2026-01-01T00:03:00.000Z"],
  ]);
  expect(vi.getTimerCount()).toBe(0);
});

it("skips stale timers after suspension and preserves the scheduled instant on late delivery", () => {
  const { start, fire } = setup("2026-01-01T00:00:00Z", everyMinute);
  start();
  vi.setSystemTime(new Date("2026-01-01T00:04:15Z"));
  vi.advanceTimersByTime(minute);
  expect(fire).not.toHaveBeenCalled();
  vi.setSystemTime(new Date("2026-01-01T00:05:17Z"));
  vi.advanceTimersByTime(45_000);
  expect(fire.mock.calls).toEqual([["one", "2026-01-01T00:06:00.000Z"]]);
});

it("isolates invalid schedules and capture failures, then fails closed on a failed refresh", () => {
  const { start, refresh, load, fire, harness } = setup(
    "2026-01-01T00:00:00Z",
    { ...everyMinute, triggerId: "invalid", timeZone: "PRIVATE" },
    everyMinute,
  );
  fire.mockImplementationOnce(() => {
    throw new Error("PRIVATE");
  });
  start();
  vi.advanceTimersByTime(2 * minute);
  expect(fire).toHaveBeenCalledTimes(2);
  expect(fire).toHaveBeenLastCalledWith("one", "2026-01-01T00:02:00.000Z");
  load.mockImplementationOnce(() => {
    throw new Error("PRIVATE");
  });
  refresh();
  expect(vi.getTimerCount()).toBe(0);
  expect(JSON.stringify(harness.logEntries)).not.toContain("PRIVATE");
});

it("skips the second occurrence of selected hours on restart, keeping every distinct minute", async () => {
  const zone = { ...everyMinute, timeZone: "America/New_York", cron: "15,30 1,2 * * *" };
  const { start, fire } = setup("2026-11-01T05:10:00Z", zone);
  const before = nextRuns(zone, new Date());
  const first = start();
  vi.advanceTimersByTime(60 * minute);
  first.controller.abort();
  await first.done;
  expect(fire.mock.calls).toEqual([
    ["one", "2026-11-01T05:15:00.000Z"],
    ["one", "2026-11-01T05:30:00.000Z"],
  ]);

  // Restart at the second 01:10. Preview and delivery must agree with uninterrupted operation.
  const after = nextRuns(zone, new Date());
  expect(after.slice(0, 3)).toEqual(before.slice(2));
  expect(after[0]).toBe("2026-11-01T07:15:00.000Z");
  start();
  vi.advanceTimersByTime(80 * minute);
  expect(fire.mock.calls).toEqual(before.slice(0, 4).map((instant) => ["one", instant]));
});

it("keeps continuous intervals during a repeated hour and handles half-hour changes", () => {
  const timeZone = "America/New_York";
  const after = new Date("2026-11-01T06:10:00Z");
  expect(nextRuns({ timeZone, cron: "30 1 * * *" }, after)[0]).toBe("2026-11-02T06:30:00.000Z");
  expect(nextRuns({ timeZone, cron: "*/15 * * * *" }, after)[0]).toBe("2026-11-01T06:15:00.000Z");
  expect(nextRuns({ timeZone: "Australia/Lord_Howe", cron: "45 1 * * *" }, new Date("2026-04-04T15:05:00Z"))[0]).toBe(
    "2026-04-05T15:15:00.000Z",
  );
});

it("deduplicates a repeated selected minute without collapsing every-hour intervals", () => {
  const first = new Date("2026-11-01T05:30:00Z");
  const second = new Date("2026-11-01T06:30:00Z");
  const daily = { ...everyMinute, timeZone: "America/New_York", cron: "30 1 * * *" };
  const hourly = { ...daily, cron: "30 * * * *" };
  expect(scheduleTick(daily, first).key).toBe(scheduleTick(daily, second).key);
  expect(scheduleTick(hourly, first).key).not.toBe(scheduleTick(hourly, second).key);
});
