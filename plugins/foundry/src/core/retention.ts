export const retention = {
  historyDays: 30,
  deduplicationDays: 90,
  eventPayloads: 10_000,
  decisions: 10_000,
} as const;

const day = 24 * 60 * 60 * 1000;
export const historyLifetime = retention.historyDays * day;
export const dedupeLifetime = retention.deduplicationDays * day;
