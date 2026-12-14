import { plural } from "../shared/text";
import type { Choice } from "../shared/picker";

const supportedZones = Intl.supportedValuesOf("timeZone");

export function zoneFormat(timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat | undefined {
  if (!timeZone || /^[+-]/.test(timeZone)) return;
  try {
    return new Intl.DateTimeFormat(undefined, { ...options, timeZone });
  } catch {
    return undefined;
  }
}

/**
 * This device's named IANA time zone for a new schedule, or UTC when the
 * runtime reports none, an offset or a UTC alias. Saved values are never rewritten.
 */
export function localZone(): string {
  let zone = "";
  try {
    zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
  if (!zone || /^(Etc\/)?(UTC|UCT|GMT|Universal|Zulu)$/i.test(zone) || !zoneFormat(zone, {})) return "UTC";
  return zone;
}

const offsets = new Map<string, string>();
/** Current UTC offset, for display and search only. DST can change it later. */
export function zoneOffset(zone: string): string {
  let offset = offsets.get(zone);
  if (offset === undefined) {
    const part = zoneFormat(zone, { timeZoneName: "shortOffset" })
      ?.formatToParts(Date.now())
      .find(({ type }) => type === "timeZoneName");
    offset = part?.value ?? "";
    offsets.set(zone, offset);
  }
  return offset;
}

function searchText(value: string) {
  return value
    .toLowerCase()
    .replace(/[_/\s]+/g, " ")
    .trim();
}

export function zoneChoices(value: string, local: string): Choice[] {
  const seen = new Set<string>();
  const choices: Choice[] = [];
  const add = (zone: string, note: string) => {
    if (!zone || seen.has(zone)) return;
    seen.add(zone);
    choices.push({ value: zone, label: zone, note: [note, zoneOffset(zone)].filter(Boolean).join(", ") });
  };
  if (value && !supportedZones.includes(value) && value !== "UTC") add(value, "Saved value");
  add(local, "This device");
  add("UTC", "");
  for (const zone of supportedZones) add(zone, "");
  return choices;
}

/** Matches typed text against the zone name or its current offset. */
export function zoneMatches({ value }: Choice, query: string) {
  const needle = searchText(query);
  return !needle || searchText(value).includes(needle) || zoneOffset(value).toLowerCase().includes(needle);
}

export function zoneCount(count: number, query: string | null) {
  if (count === 0) return "No matching time zones.";
  return query && searchText(query) ? `${plural(count, "matching time zone")}.` : `${plural(count, "time zone")}.`;
}
