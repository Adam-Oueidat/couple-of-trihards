/**
 * Calendar-date arithmetic on ISO dates (YYYY-MM-DD).
 *
 * Everything here works in UTC on purpose. A calendar date has no time zone;
 * stepping it with the local setDate/getDate drifts across a DST boundary (the
 * cursor keeps the wall clock, not midnight) and, in a zone more than twelve
 * hours from UTC (Pacific/Auckland in summer, Pacific/Kiritimati), a local noon
 * formatted with toISOString() lands on a different date entirely. Anchoring
 * at UTC midnight and reading the UTC parts back makes the answer the same in
 * every time zone the code runs in.
 */

const DAY_MS = 86_400_000;

/** `date` moved by whole days. */
export function shiftDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Same as shiftDays; kept as the name several callers already use. */
export const addDays = shiftDays;

/** Whole days from `from` to `to`: negative when `to` comes first. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Monday of the week containing `date`. */
export function mondayOf(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  return shiftDays(date, 1 - dow);
}

/** Plan weeks from the start's Monday through the end date, inclusive. */
export function weeksBetween(start: string, end: string): number {
  return Math.round(daysBetween(mondayOf(start), mondayOf(end)) / 7) + 1;
}
