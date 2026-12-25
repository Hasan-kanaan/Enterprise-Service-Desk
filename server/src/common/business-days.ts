import { zonedParts, zonedTime } from '../tickets/sla';

const label = (date: Date) => date.toISOString().slice(0, 10);

export function businessDayOf(date: Date, timezone: string) {
  const { year, month, day } = zonedParts(date, timezone);
  return label(new Date(Date.UTC(year, month - 1, day)));
}

export function businessDays(from: Date, to: Date, timezone: string) {
  const first = zonedParts(from, timezone);
  const last = businessDayOf(to, timezone);
  const labels: string[] = [];
  const starts: string[] = [];
  for (let offset = 0; labels.at(-1) !== last; offset++) {
    const date = new Date(
      Date.UTC(first.year, first.month - 1, first.day + offset),
    );
    labels.push(label(date));
    starts.push(
      zonedTime(
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,
        date.getUTCDate(),
        0,
        timezone,
      ).toISOString(),
    );
  }
  return { labels, starts };
}
