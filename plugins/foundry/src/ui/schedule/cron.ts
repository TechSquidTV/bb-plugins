export type Frequency = "daily" | "weekdays" | "weekly";
export type Recurrence = { frequency: Frequency; day: number; time: string };

export const defaultRecurrence: Recurrence = { frequency: "weekly", day: 1, time: "09:00" };
export const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function readPreset(cron: string): Recurrence | undefined {
  const [, minute, hour, weekday] = /^(\d{1,2})[ \t]+(\d{1,2})[ \t]+\*[ \t]+\*[ \t]+(\S+)$/.exec(cron.trim()) ?? [];
  if (!minute || !hour || !weekday || Number(minute) > 59 || Number(hour) > 23) return;

  const time = hour.padStart(2, "0") + ":" + minute.padStart(2, "0");
  const dayField = weekday.toLowerCase();
  if (dayField === "*") return { ...defaultRecurrence, frequency: "daily", time };
  if (dayField === "1-5" || dayField === "mon-fri") return { ...defaultRecurrence, frequency: "weekdays", time };
  const day = /^[0-7]$/.test(dayField)
    ? Number(dayField) % 7
    : days.findIndex((name) => name.slice(0, 3).toLowerCase() === dayField);
  if (day >= 0) return { frequency: "weekly", day, time };
}

export function writePreset({ frequency, day, time }: Recurrence): string {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return "";
  const hour = Number(time.slice(0, 2));
  const minute = Number(time.slice(3));
  const weekday = frequency === "weekly" ? day : frequency === "weekdays" ? "1-5" : "*";
  return `${minute} ${hour} * * ${weekday}`;
}

const clockFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

/** A short, readable summary of a cron expression, such as "Every Monday at 9:00 AM". */
export function scheduleText(cron: string): string {
  if (!cron.trim()) return "Schedule";
  const interval = /^\*\/(\d+) \* \* \* \*$/.exec(cron.trim())?.[1];
  if (cron.trim() === "* * * * *" || interval === "1") return "Every minute";
  if (interval && 60 % Number(interval) === 0) return "Every " + interval + " minutes";
  const hourly = /^(\d{1,2}) \* \* \* \*$/.exec(cron.trim())?.[1];
  if (hourly) return Number(hourly) ? "Hourly at :" + hourly.padStart(2, "0") : "Every hour";
  const preset = readPreset(cron);
  if (!preset) return "Custom schedule";
  const time = clockFormat.format(Date.UTC(2000, 0, 1, Number(preset.time.slice(0, 2)), Number(preset.time.slice(3))));
  if (preset.frequency === "daily") return `Every day at ${time}`;
  if (preset.frequency === "weekdays") return `Weekdays at ${time}`;
  return `Every ${days[preset.day] ?? "week"} at ${time}`;
}

export function scheduleWithZone(cron: string, timeZone: string) {
  return `${scheduleText(cron)} (${timeZone})`;
}
