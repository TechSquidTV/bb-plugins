import "./shared.css";
/** A local date and time in the reader's locale, such as for an exact event time. */
export function formatDateTime(value: string | number, options?: Intl.DateTimeFormatOptions) {
  return new Date(value).toLocaleString(undefined, options);
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });

/** A relative time, such as "5 min. ago", with the exact time on hover and for screen readers. */
export function Time({ value }: { value: string | null }) {
  if (!value) return <span className="trg-muted">—</span>;
  const stamp = Date.parse(value);
  const minutes = Math.trunc((stamp - Date.now()) / 60_000);
  const unit = Math.abs(minutes) < 60 ? "minute" : Math.abs(minutes) < 1_440 ? "hour" : "day";
  const divisor = unit === "minute" ? 1 : unit === "hour" ? 60 : 1_440;
  const label = relative.format(Math.trunc(minutes / divisor), unit);
  // Adapted from BB's message-time registry item.
  const exact = formatDateTime(stamp, { dateStyle: "full", timeStyle: "long" });
  return (
    <time dateTime={new Date(stamp).toISOString()} title={exact} aria-label={`${label} (${exact})`}>
      {label}
    </time>
  );
}
