# Schedules

A `cron.tick` trigger fires on a cron schedule in a named time zone. For example, `0 9 * * MON` in `America/New_York` fires Mondays at 9 a.m. New York time, whatever the UTC offset.

Preview the next five runs before saving. The editor does this automatically. From the CLI:

```sh
bb foundry schedule --cron '0 9 * * 1' --time-zone UTC
```

## Expressions

- Five fields: minute, hour, day of month, month, day of week. Seconds are always zero.
- Numbers, `*`, lists, ranges, steps and three-letter month and weekday names. At least one of the two day fields must be `*`.
- Up to 120 characters. Macros, seconds, hashed times and `?`, `L` and `#` are not supported.
- A named IANA time zone up to 80 characters, such as `UTC` or `Asia/Kathmandu`. Numeric offsets and machine time are not supported.

Invalid input fails with `invalid_schedule`. Preview and delivery use the same server-side `cron-parser`.

## Daylight saving time

- **Skipped times move forward.** In New York on March 8, 2026, a daily 02:30 run happens at 03:30 local (07:30 UTC).
- **Repeated times run once.** On November 1, 2026, a daily 01:30 run happens at the first 01:30 (05:30 UTC). Schedules that cover every hour, such as `*/15 * * * *`, run in both occurrences.

Both rules hold across a restart during the transition. Check the preview for unusual zones.

## Delivery

The BB server keeps one timer per enabled schedule and fires at the scheduled instant. There is no polling.

- **Missed runs never replay.** A tick delayed a full minute or more is skipped. After a restart or re-enable, scheduling resumes from the current time.
- **Pause** keeps timers running so that due ticks record as paused. **Disable** removes the timer.
- An invalid schedule is skipped without affecting others. A failed capture drops that tick only.

## Foundry and BB Automations

| | Foundry | BB Automations |
| --- | --- | --- |
| Recurring cron | Records a match, and can create a task or run an agent preset | Runs a job |
| One-time runs | No | Yes |
| Scripts | No | Yes |
| History | Firings, within [retention limits](limits.md#retention) | Job runs and outcomes |

Foundry does not import or replace Automations jobs. Keep existing jobs in Automations, and never schedule the same work in both, or it will run twice.
