import { describe, expect, it } from "vitest";
import { dateFromCalendarString, parseCalendarDate, parseCalendarView } from "./calendar-prefs";

describe("parseCalendarView", () => {
  it("reads week, and falls back to month for anything else", () => {
    expect(parseCalendarView("week")).toBe("week");
    expect(parseCalendarView("month")).toBe("month");
    expect(parseCalendarView(undefined)).toBe("month");
    expect(parseCalendarView("year")).toBe("month");
  });
});

describe("parseCalendarDate", () => {
  it("keeps a real date", () => {
    expect(parseCalendarDate("2026-11-16")).toBe("2026-11-16");
    expect(parseCalendarDate("2028-02-29")).toBe("2028-02-29");
  });

  it("drops a missing, malformed, impossible or out-of-range date", () => {
    expect(parseCalendarDate(undefined)).toBeNull();
    expect(parseCalendarDate("")).toBeNull();
    expect(parseCalendarDate("2026-11-16T00:00")).toBeNull();
    expect(parseCalendarDate("16/11/2026")).toBeNull();
    expect(parseCalendarDate("2026-02-30")).toBeNull();
    expect(parseCalendarDate("2026-13-01")).toBeNull();
    expect(parseCalendarDate("1999-12-31")).toBeNull();
    expect(parseCalendarDate("2101-01-01")).toBeNull();
  });
});

describe("dateFromCalendarString", () => {
  it("builds local midnight of that day", () => {
    const d = dateFromCalendarString("2026-11-16");
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 10, 16, 0]);
  });
});
