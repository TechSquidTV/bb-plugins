import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { minuteMs, scheduleIterator, type Schedule } from "./core/schedule";

// Node truncates delays above 2^31 - 1 ms to 1 ms. Split only those waits,
// retaining the original deadline without reading configuration or recalculating cron.
function waitUntil(deadline: number, due: () => void): () => void {
  const delay = () => Math.min(deadline - Date.now(), 2_147_483_647);
  let timer = setTimeout(wake, delay());
  function wake() {
    if (Date.now() < deadline) timer = setTimeout(wake, delay());
    else due();
  }
  return () => clearTimeout(timer);
}

export function startSchedules(
  bb: BbPluginApi,
  load: () => Schedule[],
  fire: (schedule: Schedule, instant: Date) => void,
): () => void {
  const active = new Map<string, Schedule & { cancel: () => void }>();
  let running = false;

  function clear() {
    for (const entry of active.values()) entry.cancel();
    active.clear();
  }

  function start(schedule: Schedule) {
    const { triggerId } = schedule;
    let next = scheduleIterator(schedule, new Date());
    function arm() {
      const instant = next();
      const deadline = instant.getTime();
      const cancel = waitUntil(deadline, () => {
        try {
          // Discard a tick whose entire scheduled minute elapsed during suspension.
          if (Date.now() - deadline < minuteMs) fire(schedule, instant);
        } catch {
          bb.log.warn("Foundry dropped a schedule event. Check plugin storage.");
        }
        // Capture may itself have stopped the service or changed this trigger.
        if (active.get(triggerId)?.cancel !== cancel) return;
        try {
          // Keep the parser's DST transition state unless we need to skip missed minutes.
          if (Date.now() - deadline >= minuteMs) next = scheduleIterator(schedule, new Date());
          arm();
        } catch {
          active.delete(triggerId);
          bb.log.warn("Foundry could not rearm a schedule.");
        }
      });
      active.set(triggerId, { ...schedule, cancel });
    }
    arm();
  }

  function refresh() {
    if (!running) return;
    let schedules: Schedule[];
    try {
      schedules = load();
    } catch {
      clear();
      bb.log.warn("Foundry could not load schedules. Check plugin storage.");
      return;
    }
    const pending = new Map(schedules.map((schedule) => [schedule.triggerId, schedule]));
    for (const [id, entry] of active) {
      const next = pending.get(id);
      if (next?.cron === entry.cron && next.timeZone === entry.timeZone && next.projectId === entry.projectId) {
        pending.delete(id);
      } else {
        entry.cancel();
        active.delete(id);
      }
    }
    for (const schedule of pending.values()) {
      try {
        start(schedule);
      } catch {
        bb.log.warn("Foundry skipped an invalid schedule.");
      }
    }
  }

  bb.background.service("schedules", {
    start(signal) {
      if (signal.aborted) return;
      return new Promise<void>((resolve) => {
        running = true;
        signal.addEventListener(
          "abort",
          () => {
            running = false;
            clear();
            resolve();
          },
          { once: true },
        );
        refresh();
      });
    },
  });
  return refresh;
}
