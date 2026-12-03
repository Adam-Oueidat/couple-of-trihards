// Validation for the /api/activities `?weeks=` window. Kept out of route.ts,
// which may only export route handlers and segment config.

const DEFAULT_WEEKS = 12;
export const MAX_WEEKS = 52;

/** The requested window, or null when it is not an integer in 1..MAX_WEEKS. */
export function parseWeeks(raw: string | null): number | null {
  if (raw === null) return DEFAULT_WEEKS;
  if (!/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return n >= 1 && n <= MAX_WEEKS ? n : null;
}
