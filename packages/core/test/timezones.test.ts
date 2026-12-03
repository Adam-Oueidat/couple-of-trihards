import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTrainingPlan,
  daysBetween,
  daysUntilRace,
  findMisdatedSessions,
  mondayOf,
  racePhase,
  shiftDays,
  weeksBetween,
  type RawTrainingPlan,
  type StravaActivity,
} from "../src";

/**
 * The suite is pinned to Europe/Copenhagen (vitest.config.ts). The date logic
 * has to give the same answers far from it too: a negative offset with its own
 * DST dates (New York), a +13 summer offset that pushes a local noon onto the
 * previous UTC date (Auckland), and +14 all year (Kiritimati). Node re-reads
 * TZ when process.env.TZ changes, so each block switches zone for its own
 * tests and the file restores the original afterwards.
 */
const ZONES = ["Europe/Copenhagen", "America/New_York", "Pacific/Auckland", "Pacific/Kiritimati"];

const original = process.env.TZ;
afterAll(() => {
  process.env.TZ = original;
});

function plan(raceDate: string, sessions: RawTrainingPlan["sessions"] = []): ReturnType<typeof buildTrainingPlan> {
  return buildTrainingPlan({
    name: "P",
    source: "Test",
    discipline: "run",
    startDate: "2026-01-01",
    raceDate,
    raceName: "Race",
    sessions: sessions.length ? sessions : [{ date: "2026-01-05", name: "Run", type: "easy", km: 5 }],
  });
}

function run(date: string, km: number): StravaActivity {
  return {
    id: Number(date.replace(/-/g, "")),
    name: `Run ${date}`,
    sport_type: "Run",
    type: "Run",
    start_date: `${date}T08:00:00Z`,
    start_date_local: `${date}T08:00:00Z`,
    distance: km * 1000,
    moving_time: km * 360,
  } as unknown as StravaActivity;
}

describe.each(ZONES)("date logic in %s", (zone) => {
  beforeAll(() => {
    process.env.TZ = zone;
  });

  it("really is running in that zone", () => {
    const offsetJan = -new Date("2026-01-15T12:00:00").getTimezoneOffset();
    const expected: Record<string, number> = {
      "Europe/Copenhagen": 60,
      "America/New_York": -300,
      "Pacific/Auckland": 780,
      "Pacific/Kiritimati": 840,
    };
    expect(offsetJan).toBe(expected[zone]);
  });

  it("steps and counts calendar dates the same way", () => {
    expect(shiftDays("2026-01-15", 1)).toBe("2026-01-16");
    expect(shiftDays("2026-01-15", -1)).toBe("2026-01-14");
    expect(shiftDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(daysBetween("2026-01-15", "2026-01-16")).toBe(1);
    expect(mondayOf("2026-01-18")).toBe("2026-01-12");
    expect(weeksBetween("2026-01-14", "2026-01-26")).toBe(3);
  });

  // Each zone's own autumn DST change, plus Europe's and America's spring one:
  // two local noons either side are 25 (or 23) hours apart.
  it.each([
    ["2026-10-24", "2026-10-26"], // Europe falls back on the 25th
    ["2026-10-31", "2026-11-02"], // America falls back on 1 Nov
    ["2026-04-04", "2026-04-06"], // New Zealand falls back on 5 Apr
    ["2026-03-07", "2026-03-09"], // America springs forward on 8 Mar
    ["2026-09-26", "2026-09-28"], // New Zealand springs forward on 27 Sep
  ])("counts %s to a race on %s as two days", (today, raceDate) => {
    const p = plan(raceDate);
    expect(daysUntilRace(p, today)).toBe(2);
    expect(racePhase(p, today)).toEqual({ state: "upcoming", days: 2 });
    expect(racePhase(p, raceDate)).toEqual({ state: "raceDay" });
    expect(racePhase(p, shiftDays(raceDate, 1))).toEqual({ state: "complete", days: 1 });
  });

  it("finds a session run a day late or a day early", () => {
    const p = plan("2026-02-28", [
      { date: "2026-01-14", name: "Tempo", type: "tempo", km: 8 },
      { date: "2026-01-21", name: "Long", type: "long", km: 16 },
    ]);
    const found = findMisdatedSessions(p, [run("2026-01-15", 8), run("2026-01-20", 16)], undefined, "2026-01-25");
    expect(found.map((f) => [f.session.name, f.activity.date, f.offsetDays])).toEqual([
      ["Tempo", "2026-01-15", 1],
      ["Long", "2026-01-20", -1],
    ]);
  });
});
