import { Disclosure } from "../shared/disclosure";
import { Failure } from "../shared/failure";

import type { SchedulePreviewResult } from "./use-schedule-preview";
import { zoneFormat } from "./zones";
import "./schedule.css";

const nextOptions: Intl.DateTimeFormatOptions = {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
};

export function SchedulePreview({ preview, timeZone }: { preview: SchedulePreviewResult; timeZone: string }) {
  const first = preview.data?.[0];
  const stamp = first === undefined ? NaN : Date.parse(first);
  const format = zoneFormat(timeZone, nextOptions) ?? zoneFormat("UTC", nextOptions);
  const summary =
    preview.state === "idle"
      ? "Choose a time and time zone to preview runs."
      : preview.state === "waiting" || preview.state === "loading"
        ? "Updating preview…"
        : preview.state === "error"
          ? ""
          : preview.data?.length === 0
            ? "No upcoming runs."
            : !Number.isFinite(stamp)
              ? "Next run unavailable."
              : undefined;
  return (
    <section
      className="trg-stack trg-schedule-preview"
      aria-label="Schedule preview"
      aria-busy={preview.state === "waiting" || preview.state === "loading"}
    >
      <p role="status" className="trg-schedule-next">
        {summary === undefined && first !== undefined ? (
          <>
            Next run <time dateTime={first}>{format?.format(stamp)}</time>
          </>
        ) : (
          summary && <span className="trg-muted">{summary}</span>
        )}
      </p>
      {preview.error && <Failure error={preview.error} fallback="Could not preview schedule." retry={preview.retry} />}
      {preview.data && preview.data.length > 0 && (
        <Disclosure className="trg-schedule-more" label="Show next five runs">
          <ScheduleTimes times={preview.data} timeZone={timeZone} />
        </Disclosure>
      )}
    </section>
  );
}

const dateOptions: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "shortOffset",
};
const utcFormat = new Intl.DateTimeFormat(undefined, { ...dateOptions, timeZone: "UTC", timeZoneName: "short" });

export function ScheduleTimes({ times, timeZone }: { times: string[]; timeZone: string }) {
  const localFormat = zoneFormat(timeZone, dateOptions);
  const showLocal = localFormat && localFormat.resolvedOptions().timeZone !== "UTC";
  return (
    <div className="trg-stack trg-schedule-times">
      {times.length === 0 ? (
        <p className="trg-muted">No upcoming runs.</p>
      ) : (
        <>
          {!localFormat && <p className="trg-muted">Local time is unavailable for this time zone.</p>}
          <table>
            <caption>Next five runs</caption>
            <thead>
              <tr>
                {showLocal && <th scope="col">Local time ({timeZone})</th>}
                <th scope="col">UTC</th>
              </tr>
            </thead>
            <tbody>
              {times.slice(0, 5).map((time, index) => {
                const stamp = Date.parse(time);
                if (!Number.isFinite(stamp)) {
                  return (
                    <tr key={index}>
                      <td colSpan={showLocal ? 2 : 1}>Run time unavailable.</td>
                    </tr>
                  );
                }
                return (
                  <tr key={index}>
                    {showLocal && (
                      <td>
                        <time dateTime={time}>{localFormat.format(stamp)}</time>
                      </td>
                    )}
                    <td>
                      <time dateTime={time}>{utcFormat.format(stamp)}</time>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
