import { CronDate, CronExpressionParser, type CronExpression } from "cron-parser";
import { TriggerError } from "./errors";
import { sourceOf, type Occurrence } from "./sources";

/** The cron expression and time zone of a schedule. */
export type ScheduleSpec = { cron: string; timeZone: string };
/** An enabled schedule trigger. */
export type Schedule = ScheduleSpec & { triggerId: string; projectId: string };

export const minuteMs = 60_000;
const numericField = /^[0-9*,/-]+$/;
const namedField = /^(?:[0-9*,/-]|[a-z]{3})+$/i;
// ICU also resolves non-IANA three-letter IDs such as PST and ACT.
const shortZones = new Set(["CET", "EET", "EST", "GMT", "HST", "MET", "MST", "PRC", "ROC", "ROK", "UCT", "UTC", "WET"]);

function namedZone(timeZone: string): string {
  // Reject numeric offsets, which newer Intl versions also support.
  if (!/^[a-z]/i.test(timeZone) || (timeZone.length === 3 && !shortZones.has(timeZone.toUpperCase()))) {
    throw new TriggerError("invalid_schedule");
  }
  return new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone;
}

function parseSchedule(schedule: ScheduleSpec, after: Date) {
  const { cron, timeZone } = sourceOf("cron.tick").config.parse({ cron: schedule.cron, timeZone: schedule.timeZone });
  // Only months and weekdays accept names. Exclude random H and other extensions.
  const fields = cron.split(/[ \t]+/);
  if (
    !Number.isFinite(after.getTime()) ||
    fields.length !== 5 ||
    fields.some((field, index) => !(index < 3 ? numericField : namedField).test(field))
  ) {
    throw new TriggerError("invalid_schedule");
  }
  // The parser's strict mode requires seconds. Fix them at zero.
  const tz = namedZone(timeZone);
  return CronExpressionParser.parse(`0 ${cron}`, { currentDate: after, tz, strict: true });
}

function selectsHours(expression: CronExpression) {
  return expression.fields.hour.values.length !== 24;
}

/** Walk across a forward transition so the parser sees the skipped hour even on restart.
 * Ignore elapsed instants. Preview and the background service use the same iterator. */
export function scheduleIterator(schedule: ScheduleSpec, after: Date) {
  const expression = parseSchedule(schedule, after);
  const selected = selectsHours(expression);
  const start = after.getTime();
  if (selected) {
    const previous = new Date(start - 60 * minuteMs);
    const offset = (date: Date) => new CronDate(date, schedule.timeZone).getUTCOffset();
    if (offset(after) > offset(previous)) expression.reset(previous);
  }
  return () => {
    let candidate = expression.next();
    while (candidate.getTime() <= start || (selected && candidate.getRepeatedTimeShift() > 0)) {
      candidate = expression.next();
    }
    return candidate.toDate();
  };
}

export function nextRuns(schedule: ScheduleSpec, after: Date): string[] {
  try {
    const next = scheduleIterator(schedule, after);
    return Array.from({ length: 5 }, () => next().toISOString());
  } catch {
    throw new TriggerError("invalid_schedule");
  }
}

/** Normalize a repeated selected minute to its first instant, even for a direct redelivery. */
export function scheduleTick(schedule: Schedule, instant: Date): Occurrence {
  const { triggerId, cron, timeZone } = schedule;
  const shift = new CronDate(instant, timeZone).getRepeatedTimeShift();
  const canonical =
    shift && selectsHours(parseSchedule(schedule, instant)) ? new Date(instant.getTime() - shift * minuteMs) : instant;
  return {
    type: "cron.tick",
    subject: triggerId,
    occurredAt: instant.toISOString(),
    data: { cron, timeZone },
    key: triggerId + "@" + canonical.toISOString(),
  };
}
