import { describe, expect, it } from "vitest";
import { isCalendarDate, isDateNear } from "../src/dates";
import { calcTrainingLoad } from "../src/training";
import type { StravaActivity } from "../src/types/strava";

const NOW = Date.parse("2026-12-03T10:00:00Z");

describe("isCalendarDate", () => {
  it("accepts a real date and rejects a shaped-like one", () => {
    expect(isCalendarDate("2026-12-03")).toBe(true);
    expect(isCalendarDate("2026-02-31")).toBe(false);
    expect(isCalendarDate("2026-13-01")).toBe(false);
    expect(isCalendarDate("tomorrow")).toBe(false);
    expect(isCalendarDate(20261203)).toBe(false);
  });
});

describe("isDateNear", () => {
  it("allows the window and a day of time-zone slack either side", () => {
    expect(isDateNear("2026-12-03", 0, 400, NOW)).toBe(true);
    expect(isDateNear("2026-12-02", 0, 400, NOW)).toBe(true);
    expect(isDateNear("2027-12-31", 0, 400, NOW)).toBe(true);
  });

  it("rejects a date far outside it", () => {
    expect(isDateNear("9999-12-31", 0, 400, NOW)).toBe(false);
    expect(isDateNear("2020-01-01", 2, 2, NOW)).toBe(false);
    expect(isDateNear("2026-12-09", 2, 2, NOW)).toBe(false);
  });
});

describe("calcTrainingLoad", () => {
  it("does not walk to a far-future today", () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const activity = {
      start_date_local: `${yesterday}T08:00:00Z`,
      moving_time: 3600,
      distance: 10000,
      type: "Run",
      sport_type: "Run",
    } as unknown as StravaActivity;
    const points = calcTrainingLoad([activity], "9999-12-31");
    expect(points.length).toBeGreaterThan(0);
    expect(points.length).toBeLessThan(900);
  });
});

describe("calcTrainingLoad with planned load", () => {
  it("does not walk to a far-future planned day either", () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const activity = {
      start_date_local: `${yesterday}T08:00:00Z`,
      moving_time: 3600,
      distance: 10000,
      type: "Run",
      sport_type: "Run",
    } as unknown as StravaActivity;
    const points = calcTrainingLoad([activity], "9999-01-01", new Map([["9998-12-30", 60]]));
    expect(points.length).toBeGreaterThan(0);
    expect(points.length).toBeLessThan(900);
  });
});
