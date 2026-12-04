/**
 * Where the athlete left the calendar, kept in two cookies so a reload lands
 * on the same view and week. Cookies rather than localStorage because the
 * dashboard is server-rendered: the server reads them and paints the saved
 * week on the first frame instead of flashing this month first.
 *
 * The view (month or week) is a preference and keeps for a year. The date is
 * a place in time and keeps for 12 hours: a reload mid-session stays put, but
 * opening the app the next day starts at today rather than an old week.
 *
 * Plain functions with no client or server imports, so both sides share them.
 */

export type CalendarView = "month" | "week";

export const CALENDAR_VIEW_COOKIE = "trilog-calendar-view";
export const CALENDAR_DATE_COOKIE = "trilog-calendar-date";

const VIEW_MAX_AGE_S = 60 * 60 * 24 * 365;
const DATE_MAX_AGE_S = 60 * 60 * 12;

export interface CalendarPrefs {
  view: CalendarView;
  /** "YYYY-MM-DD", a day inside the period on screen; null means today. */
  date: string | null;
}

export function parseCalendarView(raw: string | undefined): CalendarView {
  return raw === "week" ? "week" : "month";
}

/**
 * A cookie is whatever the browser sends, so anything but a real calendar
 * date between 2000 and 2100 is ignored rather than trusted.
 */
export function parseCalendarDate(raw: string | undefined): string | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split("-").map(Number);
  if (y < 2000 || y > 2100) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return raw;
}

/** A Date's local day as "YYYY-MM-DD". */
export function calendarDateString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "YYYY-MM-DD" to a local-midnight Date, the calendar's own convention. */
export function dateFromCalendarString(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function setCookie(name: string, value: string, maxAge: number) {
  document.cookie = `${name}=${value}; Path=/dashboard; Max-Age=${maxAge}; SameSite=Lax`;
}

export function saveCalendarView(view: CalendarView) {
  setCookie(CALENDAR_VIEW_COOKIE, view, VIEW_MAX_AGE_S);
}

export function saveCalendarDate(dateStr: string) {
  setCookie(CALENDAR_DATE_COOKIE, dateStr, DATE_MAX_AGE_S);
}
