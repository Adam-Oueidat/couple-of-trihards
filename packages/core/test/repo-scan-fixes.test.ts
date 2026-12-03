import { describe, expect, it } from "vitest";
import {
  addDays,
  applyAdjustment,
  applyDraftEdit,
  buildBlockRecap,
  buildTrainingPlan,
  calcTrainingLoad,
  daysBetween,
  estimateRunThreshold,
  estimateSessionMinutes,
  estimateTSS,
  expandDraft,
  expectedSessionTss,
  findScheduleConflicts,
  getDiscipline,
  matchSessions,
  mondayOf,
  parseRawTrainingPlan,
  planWeeks,
  readAthleteState,
  readBlock,
  resolveZoneModel,
  sessionSlug,
  shiftDays,
  thresholdPaceFrom,
  weeksBetween,
  type CheckedAdjustment,
  type PlanOverrideMap,
  type RawTrainingPlan,
  type SessionWithStatus,
  type StravaActivity,
  type SuggestInput,
  type SuggestedSession,
  type TrainingPlan,
} from "../src";
import * as core from "../src";

const TODAY = "2026-09-22"; // a Tuesday

const ZONES = resolveZoneModel(
  {
    heart_rate: {
      custom_zones: false,
      zones: [
        { min: 0, max: 133 },
        { min: 133, max: 165 },
        { min: 165, max: 182 },
        { min: 182, max: 198 },
        { min: 198, max: -1 },
      ],
    },
  },
  200,
);

let nextId = 1;

function day(offset: number, from = TODAY): string {
  return shiftDays(from, offset);
}

function act(
  date: string,
  sport: string,
  km: number,
  minutes: number,
  over: Partial<StravaActivity> = {},
): StravaActivity {
  return {
    id: nextId++,
    name: `${sport} ${date}`,
    sport_type: sport,
    type: sport,
    start_date: `${date}T08:00:00Z`,
    start_date_local: `${date}T08:00:00Z`,
    distance: km * 1000,
    moving_time: minutes * 60,
    average_heartrate: 150,
    manual: false,
    ...over,
  } as unknown as StravaActivity;
}

function suggestInput(over: Partial<SuggestInput> = {}): SuggestInput {
  const history: StravaActivity[] = [];
  for (let i = 2; i < 80; i += 2) history.push(act(day(-i), "Run", 10, 60));
  return {
    activities: history,
    trainingLoad: [{ date: TODAY, ctl: 60, atl: 60, tsb: 0, dailyTSS: 0 }],
    plan: null,
    zones: ZONES,
    today: TODAY,
    ...over,
  };
}

function raw(sessions: RawTrainingPlan["sessions"], over: Partial<RawTrainingPlan> = {}): RawTrainingPlan {
  return {
    name: "Block",
    source: "Test",
    discipline: "multi",
    startDate: "2026-09-01",
    raceDate: "2026-10-31",
    raceName: "",
    sessions,
    ...over,
  };
}

// ---------------------------------------------------------------------------
// 1. Walks, hikes and yoga are not full training load; nor a "last hard day"
// ---------------------------------------------------------------------------

describe("activities outside the three sports and the gym", () => {
  it("count at a recovery fraction of a minute, not a full point", () => {
    expect(estimateTSS(act(TODAY, "Walk", 10, 120))).toBe(36);
    expect(estimateTSS(act(TODAY, "Hike", 10, 180))).toBe(54);
    // A run of the same length still counts in full.
    expect(estimateTSS(act(TODAY, "Run", 10, 120))).toBe(120);
  });

  it("still trust a suffer score when Strava has one", () => {
    expect(estimateTSS(act(TODAY, "Hike", 10, 180, { suffer_score: 140 }))).toBe(140);
  });

  it("never make a hike the hard day the next session waits on", () => {
    const hike = act(day(-1), "Hike", 25, 360, { suffer_score: 400 });
    const s = readAthleteState(suggestInput({ activities: [...suggestInput().activities, hike] }));
    expect(s.lastHard?.name ?? null).not.toBe(hike.name);
    expect(s.daysSinceHard).not.toBe(1);
  });

  it("let a hard run still be the hard day", () => {
    const run = act(day(-1), "Run", 14, 75, { suffer_score: 250 });
    const s = readAthleteState(suggestInput({ activities: [...suggestInput().activities, run] }));
    expect(s.lastHard?.name).toBe(run.name);
  });
});

// ---------------------------------------------------------------------------
// 8. Strava's newer cycling sport types are rides
// ---------------------------------------------------------------------------

describe("sport mapping", () => {
  it.each(["EMountainBikeRide", "Handcycle", "Velomobile", "EBikeRide", "GravelRide"])(
    "reads %s as a ride",
    (t) => {
      expect(getDiscipline(act(TODAY, t, 20, 60))).toBe("ride");
    },
  );

  it.each(["Walk", "Hike", "Yoga", "Rowing", "NordicSki"])("reads %s as other", (t) => {
    expect(getDiscipline(act(TODAY, t, 5, 60))).toBe("other");
  });
});

// ---------------------------------------------------------------------------
// 2. One activity credits one session
// ---------------------------------------------------------------------------

describe("matchSessions hands each activity to one session", () => {
  const plan = buildTrainingPlan(
    raw([
      { date: "2026-09-10", name: "Long ride", type: "long", km: 60, discipline: "ride" },
      { date: "2026-09-10", name: "Easy spin", type: "easy", km: 20, discipline: "ride" },
    ]),
  );

  it("does not let one long ride complete both of the day's rides", () => {
    const rows = matchSessions(plan, [act("2026-09-10", "Ride", 65, 150)], undefined, TODAY);
    expect(rows.find((r) => r.name === "Long ride")?.status).toBe("completed");
    expect(rows.find((r) => r.name === "Easy spin")?.status).toBe("missed");
  });

  it("gives the biggest activity to the biggest session", () => {
    const rides = [act("2026-09-10", "Ride", 21, 45), act("2026-09-10", "Ride", 61, 140)];
    const rows = matchSessions(plan, rides, undefined, TODAY);
    const long = rows.find((r) => r.name === "Long ride")!;
    const easy = rows.find((r) => r.name === "Easy spin")!;
    expect([long.status, easy.status]).toEqual(["completed", "completed"]);
    expect(long.matchedActivityIds).toEqual([rides[1].id]);
    expect(easy.matchedActivityIds).toEqual([rides[0].id]);
  });

  it("still sums a single session's activities, as a run recorded in two halves", () => {
    const solo = buildTrainingPlan(raw([{ date: "2026-09-10", name: "Run", type: "easy", km: 10, discipline: "run" }]));
    const rows = matchSessions(solo, [act("2026-09-10", "Run", 5, 30), act("2026-09-10", "Run", 5, 30)], undefined, TODAY);
    expect(rows[0]).toMatchObject({ status: "completed", actualKm: 10 });
  });

  it("shares the pool with a calendar workout on the same day", () => {
    const solo = buildTrainingPlan(raw([{ date: "2026-09-10", name: "Run", type: "easy", km: 10, discipline: "run" }]));
    const rows = matchSessions(solo, [act("2026-09-10", "Run", 10, 60)], undefined, TODAY, [
      { id: "w1", date: "2026-09-10", discipline: "run", name: "Shakeout", distanceKm: 3 },
    ]);
    expect(rows.filter((r) => r.status === "completed")).toHaveLength(1);
  });

  it("leaves a skipped session's activity free, and counts it as extra in the week", () => {
    const solo = buildTrainingPlan(raw([{ date: "2026-09-10", name: "Run", type: "easy", km: 10, discipline: "run" }]));
    const s = solo.sessions[0];
    const skip: PlanOverrideMap = {
      [s.id]: { sessionId: s.id, originalDate: s.date, newDate: s.date, movedAt: "", skipped: true },
    };
    const run = act("2026-09-10", "Run", 10, 60);
    expect(matchSessions(solo, [run], skip, TODAY)[0].matchedActivityIds).toBeUndefined();
    const [week] = planWeeks(solo, [run], skip, TODAY);
    expect(week).toMatchObject({ doneMin: 0, extraMin: 60 });
  });
});

// ---------------------------------------------------------------------------
// 5. Session ids never collide
// ---------------------------------------------------------------------------

describe("session ids", () => {
  it("keeps every id of a plan without a collision exactly as its slug", () => {
    const p = raw([
      { date: "2026-09-10", name: "Easy run", type: "easy", km: 8, discipline: "run" },
      { date: "2026-09-11", name: "Easy run", type: "easy", km: 8, discipline: "run" },
      { date: "2026-09-11", name: "Swim drills!", type: "easy", km: 2, discipline: "swim" },
    ]);
    expect(buildTrainingPlan(p).sessions.map((s) => s.id)).toEqual(
      p.sessions.map((s) => sessionSlug(s.date, s.name)),
    );
    expect(buildTrainingPlan(p).sessions[2].id).toBe("2026-09-11-swim-drills");
  });

  it("tells apart names that slug alike, skipping a suffix another session owns", () => {
    const ids = buildTrainingPlan(
      raw([
        { date: "2026-09-10", name: "Easy run", type: "easy", km: 8, discipline: "run" },
        { date: "2026-09-10", name: "easy run!", type: "easy", km: 5, discipline: "run" },
        { date: "2026-09-10", name: "Easy run 2", type: "easy", km: 4, discipline: "run" },
        { date: "2026-09-10", name: "EASY RUN", type: "easy", km: 3, discipline: "run" },
      ]),
    ).sessions.map((s) => s.id);
    expect(ids).toEqual([
      "2026-09-10-easy-run",
      "2026-09-10-easy-run-3",
      "2026-09-10-easy-run-2",
      "2026-09-10-easy-run-4",
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("expandDraft never gives two sessions on a day the same id", () => {
    const ses = (name: string) => ({ day: "mon" as const, name, discipline: "run" as const, type: "easy" as const, km: 5, durationMin: 30, notes: "" });
    const { plan } = expandDraft(
      { name: "P", why: "", assumptions: [], weeks: [{ phase: "Base", focus: "", sessions: [ses("Easy"), ses("easy!"), ses("Easy"), ses("Easy (2)")] }] },
      { prompt: "x", startDate: "2026-10-05" },
    );
    const ids = buildTrainingPlan(plan).sessions.map((s) => s.id);
    expect(new Set(ids).size).toBe(4);
    expect(plan.sessions.map((s) => s.name)).toEqual(["Easy", "easy! (2)", "Easy (3)", "Easy (2) (2)"]);
  });

  it("applyAdjustment suffixes a second coach session on a day, by slug", () => {
    const base = parseRawTrainingPlan(
      raw([{ date: "2026-10-06", name: "Easy run", type: "easy", km: 8, discipline: "run" }], {
        discipline: "run",
        startDate: "2026-10-05",
      }),
    );
    const add = (name: string): CheckedAdjustment["changes"][number] => ({
      action: "add",
      before: null,
      after: { date: "2026-10-06", name, type: "easy", km: 5, discipline: "run" },
      why: "",
    });
    const next = applyAdjustment(base, { changes: [add("easy run"), add("Easy run")], kept: [], rejected: 0 });
    expect(next.sessions.map((s) => s.name)).toEqual(["Easy run", "easy run (coach)", "Easy run (coach 2)"]);
    const ids = buildTrainingPlan(next).sessions.map((s) => s.id);
    expect(new Set(ids).size).toBe(3);
  });

  it("applyDraftEdit renames a moved session whose name slugs like one on the new day", () => {
    const draft = parseRawTrainingPlan(
      raw(
        [
          { date: "2026-10-06", name: "Easy run", type: "easy", km: 8, discipline: "run" },
          { date: "2026-10-07", name: "easy run!", type: "easy", km: 5, discipline: "run" },
        ],
        { discipline: "run", startDate: "2026-10-05" },
      ),
    );
    const id = buildTrainingPlan(draft).sessions[1].id;
    const moved = applyDraftEdit(draft, { sessionId: id, action: "move", date: "2026-10-06" }, { prompt: "x", startDate: "2026-10-05" });
    const ids = buildTrainingPlan(moved).sessions.map((s) => s.id);
    expect(new Set(ids).size).toBe(2);
    expect(moved.sessions.map((s) => s.name)).toEqual(["Easy run", "easy run! (2)"]);
  });
});

// ---------------------------------------------------------------------------
// 7. Hours in the block read never say "60m"
// ---------------------------------------------------------------------------

describe("block read durations", () => {
  it("carries a rounded hour instead of printing 1h 60m", () => {
    // Three runs of 39.9 min: 119.7 min, which used to print "1h 60m".
    const now = [1, 3, 5].map((d) => act(day(-d), "Run", 8, 39.9));
    const before = [act(day(-50), "Run", 8, 30)];
    const recap = buildBlockRecap([...now, ...before], calcTrainingLoad([...now, ...before], TODAY), TODAY);
    const text = readBlock(recap, 20).map((i) => `${i.headline} ${i.detail}`).join(" ");
    expect(text).not.toMatch(/60m/);
    expect(text).toContain("2h 0m");
  });
});

// ---------------------------------------------------------------------------
// 9. Threshold ignores manual and distance-less runs
// ---------------------------------------------------------------------------

describe("threshold evidence", () => {
  const thresholdInput = (activities: StravaActivity[]) => ({
    plan: null,
    activities,
    today: TODAY,
    zones: ZONES,
  });

  it("never turns a zero-distance race into Infinity", () => {
    expect(Number.isFinite(thresholdPaceFrom(0, 1800))).toBe(false);
    expect(thresholdPaceFrom(0, 1800)).not.toBe(Infinity);
    const race = act(day(-3), "Run", 0, 40, { workout_type: 1 } as Partial<StravaActivity>);
    expect(estimateRunThreshold(thresholdInput([race]))).toBeNull();
  });

  it("skips a run under a kilometre and a manual entry", () => {
    const short = act(day(-3), "Run", 0.5, 20, { workout_type: 1, average_heartrate: 190 } as Partial<StravaActivity>);
    const manual = act(day(-4), "Run", 10, 40, { workout_type: 1, manual: true } as Partial<StravaActivity>);
    expect(estimateRunThreshold(thresholdInput([short, manual]))).toBeNull();
  });

  it("still reads a real race", () => {
    const race = act(day(-3), "Run", 10, 40, { workout_type: 1 } as Partial<StravaActivity>);
    const t = estimateRunThreshold(thresholdInput([race]));
    expect(t?.source).toBe("race");
    expect(Number.isFinite(t!.secPerKm)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 10. Easing a clashing ride swaps it for an easy ride
// ---------------------------------------------------------------------------

describe("schedule conflict ease option", () => {
  const INTERVALS: SuggestedSession = {
    name: "6 x 400 m",
    discipline: "run",
    kind: "intervals",
    durationMin: 55,
    steps: [],
    blocks: [],
    threshold: { kind: "effort" },
    summary: "",
  };

  function planWith(discipline: "run" | "ride"): TrainingPlan {
    return {
      name: "Block",
      source: "Test",
      discipline,
      startDate: day(-30),
      raceDate: day(40),
      raceName: "",
      sessions: [
        { id: "p0", date: day(1), originalDate: day(1), name: "Threshold intervals", type: "intervals", km: discipline === "ride" ? 40 : 10, discipline },
      ],
    };
  }

  it("offers an easy ride for a hard ride", () => {
    const [c] = findScheduleConflicts(suggestInput({ plan: planWith("ride") }), INTERVALS);
    const ease = c.options.find((o) => o.action === "ease")!;
    expect(ease.replacement?.discipline).toBe("ride");
    expect(ease.label).toBe("Swap for an easy ride");
  });

  it("still offers an easy run for a hard run", () => {
    const [c] = findScheduleConflicts(suggestInput({ plan: planWith("run") }), INTERVALS);
    const ease = c.options.find((o) => o.action === "ease")!;
    expect(ease.replacement?.discipline).toBe("run");
    expect(ease.label).toBe("Swap for an easy run");
  });
});

// ---------------------------------------------------------------------------
// 13. One set of date helpers and one minutes estimate
// ---------------------------------------------------------------------------

describe("shared helpers", () => {
  it("step, count and bucket calendar dates in UTC", () => {
    expect(addDays).toBe(shiftDays);
    expect(shiftDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(shiftDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
    expect(daysBetween("2026-10-26", "2026-10-24")).toBe(-2);
    expect(mondayOf("2026-09-27")).toBe("2026-09-21");
    expect(weeksBetween("2026-09-23", "2026-10-05")).toBe(3);
  });

  it("estimate a session's minutes one way for the plan and its expected load", () => {
    const strength = { discipline: "strength" as const, km: 0 };
    expect(estimateSessionMinutes(strength)).toBe(30);
    expect(estimateSessionMinutes({ discipline: "run", km: 0, durationMin: 0 })).toBe(45);
    const row = { ...strength, id: "x", date: TODAY, originalDate: TODAY, name: "Gym", type: "easy", status: "upcoming" } as SessionWithStatus;
    // 30 planned minutes at strength's 0.6 a minute.
    expect(expectedSessionTss(row)).toBe(18);
    // A calendar duration of 0 is "not given", not a zero-minute session.
    expect(expectedSessionTss(row, 0)).toBe(18);
  });
});

// ---------------------------------------------------------------------------
// 15. The seed plan is not reachable from the package root
// ---------------------------------------------------------------------------

describe("seed plan entry point", () => {
  it("is not exported from @trihards/core's root", () => {
    expect("SEED_PLAN" in core).toBe(false);
  });

  it("is available from its own entry point", async () => {
    const { SEED_PLAN } = await import("../src/seed-plan");
    expect(SEED_PLAN.sessions.length).toBeGreaterThan(0);
  });
});
