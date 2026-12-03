import { StravaActivity } from "./types/strava";
import { daysBetween, shiftDays } from "./dates";
import { getDiscipline, getWeekStart, localToday } from "./training";
import type { TrainingDiscipline } from "./recap";

export type SessionType =
  | "easy"
  | "intervals"
  | "tempo"
  | "long"
  | "time_trial"
  | "race";

export const SESSION_TYPES: readonly SessionType[] = [
  "easy",
  "intervals",
  "tempo",
  "long",
  "time_trial",
  "race",
];

export interface PlannedSession {
  id: string;
  date: string;
  originalDate: string;
  name: string;
  type: SessionType;
  km: number;
  /** The session's own sport; for a single-sport plan, the plan's. */
  discipline: TrainingDiscipline;
  /** Planned minutes, when the plan prescribes time rather than (or as well as) distance. */
  durationMin?: number;
  /** What the session is for or how to do it, e.g. "last 20 min at race pace". */
  notes?: string;
  movedFrom?: string;
  moveReason?: string;
  hidden?: boolean;
  // "Planned, but I did not do it, because X." Unlike `hidden` the session
  // stays in every view — skipping is training information, removing is not.
  skipped?: boolean;
  skipReason?: string;
}

export interface TrainingPlan {
  name: string;
  source: string;
  /** run / ride / swim for a single-sport plan, "multi" when sessions differ. */
  discipline: string;
  startDate: string;
  raceDate: string;
  raceName: string;
  sessions: PlannedSession[];
}

// The stored / authored shape of a session: no derived `id`, and none of the
// override fields, since both are computed when the plan is materialised. This
// is exactly what the `training_plans.sessions` JSON column holds and what the
// PDF parser is asked to produce, so one validator covers both paths.
export interface RawPlannedSession {
  date: string;
  name: string;
  type: SessionType;
  km: number;
  /** Omitted by single-sport plans, whose sessions take the plan's discipline. */
  discipline?: TrainingDiscipline;
  durationMin?: number;
  notes?: string;
}

export type RawTrainingPlan = Omit<TrainingPlan, "sessions"> & {
  sessions: RawPlannedSession[];
};

export interface PlanOverride {
  sessionId: string;
  originalDate: string;
  newDate: string;
  movedAt: string;
  // Why the session was *moved*. The skip reason is separate below, because a
  // session can be both rescheduled and then skipped.
  reason?: string;
  hidden?: boolean;
  skipped?: boolean;
  skipReason?: string;
  // Athlete edits to the session's own fields. Undefined means "unchanged".
  // The session id is derived from the STORED plan's (date, name) in
  // buildTrainingPlan, before overrides are applied, so renaming here can
  // never re-derive the id and orphan the override row.
  name?: string;
  type?: SessionType;
  km?: number;
  durationMin?: number;
}

export type PlanOverrideMap = Record<string, PlanOverride>;

// A calendar custom workout, reduced to the fields the plan views need. The web
// app's CustomWorkout (a superset) is structurally assignable to this, so it can
// be passed straight through without a mapping. Kept here so core stays free of
// the db package. `distanceKm` is null for duration-only workouts.
export interface CustomWorkoutInput {
  id: string;
  date: string;
  discipline: TrainingDiscipline;
  name: string;
  distanceKm: number | null;
  /** Used to estimate the load of a workout that has not happened yet. */
  durationMin?: number | null;
}

/** The sport a session without its own takes: single-sport plans are run, ride or swim. */
function planDefaultDiscipline(discipline: string): TrainingDiscipline {
  return discipline === "ride" || discipline === "swim" ? discipline : "run";
}

/**
 * The id a session's (date, name) derives. Case and punctuation fold away, so
 * "Easy Run" and "easy run!" on one day derive the same slug: anything that
 * keeps ids unique has to compare slugs, not raw names.
 */
export function sessionSlug(date: string, name: string): string {
  return `${date}-${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
}

/**
 * `name`, or the first of `name (2)`, `name (3)`… (or `name (suffix)`,
 * `name (suffix 2)`… when a suffix is given) whose slug on `date` is not in
 * `taken`. The chosen slug is added to `taken`, so calling this for every new
 * session in turn never hands two of them the same id.
 */
export function uniqueSessionName(
  date: string,
  name: string,
  taken: Set<string>,
  suffix?: string,
): string {
  let candidate = name;
  for (let n = 1; taken.has(sessionSlug(date, candidate)); n++) {
    candidate = suffix
      ? `${name} (${n === 1 ? suffix : `${suffix} ${n}`})`
      : `${name} (${n + 1})`;
  }
  taken.add(sessionSlug(date, candidate));
  return candidate;
}

/**
 * One id per session. A session keeps its plain slug whenever that slug is its
 * own, which is every session in a plan without a collision, so ids already
 * stored in plan_overrides keep matching. Only the second (third…) session
 * sharing a slug gets a suffix, and the suffix skips any slug another session
 * already derives on its own: "Easy run" twice beside an "Easy run 2" gives
 * `-easy-run`, `-easy-run-2` (the real one) and `-easy-run-3`.
 */
function sessionIds(sessions: { date: string; name: string }[]): string[] {
  const slugs = sessions.map((s) => sessionSlug(s.date, s.name));
  const taken = new Set(slugs);
  const assigned = new Set<string>();
  return slugs.map((slug) => {
    if (!assigned.has(slug)) {
      assigned.add(slug);
      return slug;
    }
    let n = 2;
    while (taken.has(`${slug}-${n}`)) n++;
    const id = `${slug}-${n}`;
    taken.add(id);
    assigned.add(id);
    return id;
  });
}

// Materialise an authored/stored plan into the shape the views consume: every
// session gains the stable slug id (date + name) that plan_overrides keys on,
// plus an `originalDate` so a moved session can always be reset.
export function buildTrainingPlan(raw: RawTrainingPlan): TrainingPlan {
  const ids = sessionIds(raw.sessions);
  return {
    name: raw.name,
    source: raw.source,
    discipline: raw.discipline,
    startDate: raw.startDate,
    raceDate: raw.raceDate,
    raceName: raw.raceName,
    sessions: raw.sessions.map((s, i) => ({
      id: ids[i],
      date: s.date,
      originalDate: s.date,
      name: s.name,
      type: s.type,
      km: s.km,
      discipline: s.discipline ?? planDefaultDiscipline(raw.discipline),
      ...(s.durationMin ? { durationMin: s.durationMin } : {}),
      ...(s.notes ? { notes: s.notes } : {}),
    })),
  };
}

/**
 * The plan's sessions, each carrying its sport. buildTrainingPlan already sets
 * it; this also covers a plan assembled by hand, which a single-sport plan's
 * sessions inherit from the plan.
 */
export function planSessions(trainingPlan: TrainingPlan | null): PlannedSession[] {
  if (!trainingPlan) return [];
  const fallback = planDefaultDiscipline(trainingPlan.discipline);
  return trainingPlan.sessions.map((s) => (s.discipline ? s : { ...s, discipline: fallback }));
}

export function applyPlanOverrides(
  sessions: PlannedSession[],
  overrides?: PlanOverrideMap,
): PlannedSession[] {
  if (!overrides) return sessions;
  return sessions.map((s) => {
    const override = overrides[s.id];
    if (!override) return s;
    return {
      ...s,
      date: override.newDate,
      movedFrom: override.newDate !== s.originalDate ? s.originalDate : undefined,
      moveReason: override.reason,
      hidden: override.hidden,
      skipped: override.skipped,
      skipReason: override.skipReason,
      name: override.name ?? s.name,
      type: override.type ?? s.type,
      km: override.km ?? s.km,
      durationMin: override.durationMin ?? s.durationMin,
    };
  });
}

export type SessionStatus =
  | "completed"
  | "partial"
  | "missed"
  | "skipped"
  | "upcoming"
  | "today";

export interface SessionWithStatus extends PlannedSession {
  status: SessionStatus;
  actualKm?: number;
  /** Minutes of same-sport activity on the day, when the session is graded by time. */
  actualMin?: number;
  matchedActivity?: string;
  /** Ids of the activities credited to this session; each activity credits one session at most. */
  matchedActivityIds?: number[];
  isCustom?: boolean;
}

/**
 * Grade a session against the same-day activities of its own sport. Distance
 * decides when the session prescribes km, time when it prescribes only
 * minutes, and showing up decides when it prescribes neither (a strength
 * session). 80% of the target counts as done, as it always has for runs.
 */
export function gradeSession(
  session: Pick<PlannedSession, "km" | "durationMin">,
  acts: StravaActivity[],
): { status: "completed" | "partial"; actualKm: number; actualMin: number } | null {
  if (acts.length === 0) return null;
  const actualKm = Math.round(acts.reduce((sum, a) => sum + a.distance / 1000, 0) * 10) / 10;
  const actualMin = Math.round(acts.reduce((sum, a) => sum + a.moving_time / 60, 0));
  const done =
    session.km > 0
      ? actualKm >= session.km * 0.8
      : session.durationMin
        ? actualMin >= session.durationMin * 0.8
        : true;
  return { status: done ? "completed" : "partial", actualKm, actualMin };
}

// `trainingPlan` is this athlete's own plan, and it leads the parameter list
// precisely because it is required and has no default: an athlete with no plan
// is passed `null` and gets no plan sessions, never someone else's.
//
// `today` is an athlete-local ISO date (YYYY-MM-DD). It defaults to the local
// date, which is correct when these run client-side (PlannedVsActual); server
// callers (the coach) must pass the athlete's resolved local date so they don't
// fall back to the server's UTC clock and drift a day ahead.
export function matchSessions(
  trainingPlan: TrainingPlan | null,
  activities: StravaActivity[],
  overrides?: PlanOverrideMap,
  today: string = localToday(),
  customWorkouts: CustomWorkoutInput[] = [],
): SessionWithStatus[] {
  // Drop hidden ("Removed" in the calendar) sessions so the plan list and the
  // calendar agree; the calendar skips them with the same check. With no plan
  // there is nothing to schedule — only the athlete's own custom workouts.
  const sessions = applyPlanOverrides(
    planSessions(trainingPlan),
    overrides,
  ).filter((s) => !s.hidden);

  // Same-day activities by sport: a session is graded only against its own.
  const byDayDiscipline = new Map<string, StravaActivity[]>();
  for (const act of activities) {
    const key = `${act.start_date_local.split("T")[0]}|${getDiscipline(act)}`;
    byDayDiscipline.set(key, [...(byDayDiscipline.get(key) ?? []), act]);
  }

  const dateStatus = (date: string): SessionStatus =>
    date === today ? "today" : date > today ? "upcoming" : "missed";

  // Custom workouts the athlete added on the calendar (any discipline), graded
  // exactly like plan sessions so they sit in the same lists.
  const customBases: SessionWithStatus[] = customWorkouts.map((w) => ({
    id: w.id,
    date: w.date,
    originalDate: w.date,
    name: w.name,
    // `type` is run-plan-specific and unused for custom rows (the UI shows
    // `discipline` instead); "easy" is a benign placeholder to satisfy the type.
    type: "easy",
    km: w.distanceKm ?? 0,
    discipline: w.discipline,
    ...(w.durationMin ? { durationMin: w.durationMin } : {}),
    isCustom: true,
    status: "upcoming",
  }));

  // Skipped is decided before anything else, and deliberately outranks even
  // `today`/`upcoming`: the athlete has stated they are not doing this one,
  // which is a fact about the session, not a function of the date. Grading it
  // against a same-day activity would also be wrong in both directions — a
  // swap ("skipped the run, swam instead") is not a completed run, and an
  // easy shakeout on the same day is not a half-finished interval session. So
  // a skipped session takes no activity, and leaves the day's to the others.
  const credited = allocateActivities(
    [...sessions.filter((s) => !s.skipped), ...customBases],
    byDayDiscipline,
  );

  const grade = (session: PlannedSession): SessionWithStatus => {
    const acts = credited.get(session) ?? [];
    const g = gradeSession(session, acts);
    if (g) {
      return {
        ...session,
        ...g,
        matchedActivity: acts[0].name,
        matchedActivityIds: acts.map((a) => a.id),
      };
    }
    return { ...session, status: dateStatus(session.date) };
  };

  const planResults: SessionWithStatus[] = sessions.map((session) =>
    session.skipped ? { ...session, status: "skipped" as const } : grade(session),
  );
  const customResults: SessionWithStatus[] = customBases.map(grade);

  return [...planResults, ...customResults].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
}

/**
 * Which same-day, same-sport activities each session is graded against.
 *
 * An activity credits one session at most. A day with one session of a sport
 * gives it every activity of that sport (a run recorded in two halves is still
 * one run). A day with several (an easy swim in the morning, a main set in the
 * evening) hands them out biggest first: the session with the largest target
 * takes the largest remaining activity, and the smallest session takes what is
 * left. Without this one long ride "completed" both of the day's rides.
 */
function allocateActivities(
  sessions: PlannedSession[],
  byDayDiscipline: Map<string, StravaActivity[]>,
): Map<PlannedSession, StravaActivity[]> {
  const groups = new Map<string, PlannedSession[]>();
  for (const s of sessions) {
    const key = `${s.date}|${s.discipline}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const out = new Map<PlannedSession, StravaActivity[]>();
  for (const [key, group] of groups) {
    const pool = [...(byDayDiscipline.get(key) ?? [])];
    if (pool.length === 0) continue;
    // Stable sorts: ties keep the plan's (then the athlete's) order.
    const ordered = [...group].sort((a, b) => estimateSessionMinutes(b) - estimateSessionMinutes(a));
    const bySize = [...pool].sort((a, b) => b.moving_time - a.moving_time);
    ordered.forEach((s, i) => {
      if (bySize.length === 0) return;
      if (i === ordered.length - 1) {
        // The last session takes the rest, in the order they were recorded.
        const left = new Set(bySize);
        out.set(s, pool.filter((a) => left.has(a)));
        bySize.length = 0;
      } else {
        out.set(s, [bySize.shift()!]);
      }
    });
  }
  return out;
}

/**
 * Minutes a session is planned to take. A session with no duration is
 * estimated from its distance at an easy pace, and one with neither from its
 * sport (30 min for strength, 45 for anything else), so a km-only run still
 * counts toward a week's planned time.
 *
 * The one estimate in core: the plan weeks, the draft preview and the expected
 * load of a scheduled session all read minutes from here. A durationMin of 0
 * means "not given", as it does everywhere a plan is parsed.
 */
export function estimateSessionMinutes(s: {
  discipline: TrainingDiscipline;
  km: number;
  durationMin?: number | null;
}): number {
  if (s.durationMin) return s.durationMin;
  if (s.km <= 0) return s.discipline === "strength" ? 30 : 45;
  return s.discipline === "swim" ? s.km * 25 : s.discipline === "ride" ? s.km * 2.4 : s.km * 6;
}

/** One sport's week: planned, done as planned, and done on top of the plan. */
export interface SportWeek {
  plannedMin: number;
  plannedKm: number;
  /** Planned work whose day has come (today included): what "on track" is measured against. */
  dueMin: number;
  dueKm: number;
  /** Activities on a day that has a session of this sport planned. */
  doneMin: number;
  doneKm: number;
  /** Activities of this sport on a day with none of it planned. */
  extraMin: number;
  extraKm: number;
}

export interface PlanWeek extends SportWeek {
  weekStart: string;
  isCurrentWeek: boolean;
  isFuture: boolean;
  /** Each sport the week plans or the athlete trained. */
  sports: Partial<Record<TrainingDiscipline, SportWeek>>;
  /** The week's graded sessions, from matchSessions, so rows and totals agree. */
  sessions: SessionWithStatus[];
  counts: Record<"completed" | "partial" | "missed" | "skipped" | "remaining", number>;
}

/**
 * How a plan, a week at a time, compares with what the athlete did.
 *
 * Built from matchSessions and its rule (an activity counts toward a session
 * of its sport on the same day), so a week's totals can never disagree with
 * the session rows under them. An activity on a day with nothing of its sport
 * planned is "extra": real training, shown, but not credited to the plan.
 * Removed (hidden) sessions drop out; skipped ones stay planned, since the plan
 * did ask for them. Weeks run contiguously from the first planned week to the
 * last, so a week the plan leaves empty still shows as one.
 */
export function planWeeks(
  trainingPlan: TrainingPlan | null,
  activities: StravaActivity[],
  overrides?: PlanOverrideMap,
  today: string = localToday(),
  customWorkouts: CustomWorkoutInput[] = [],
): PlanWeek[] {
  const sessions = matchSessions(trainingPlan, activities, overrides, today, customWorkouts);
  if (sessions.length === 0) return [];

  const weekOf = (date: string) => getWeekStart(new Date(date + "T12:00:00"));
  const currentWeek = weekOf(today);
  const weeks = new Map<string, PlanWeek>();
  const first = weekOf(sessions[0].date);
  const last = weekOf(sessions[sessions.length - 1].date);
  for (let w = first; w <= last; w = shiftDays(w, 7)) {
    weeks.set(w, {
      ...emptySport(),
      weekStart: w,
      isCurrentWeek: w === currentWeek,
      isFuture: w > currentWeek,
      sports: {},
      sessions: [],
      counts: { completed: 0, partial: 0, missed: 0, skipped: 0, remaining: 0 },
    });
  }
  const sportOf = (week: PlanWeek, d: TrainingDiscipline) => (week.sports[d] ??= emptySport());

  // Days with a session of each sport the athlete still meant to do. A skipped
  // session is left out on purpose: it stays planned (its minutes count above),
  // but the athlete said they did not do it, so whatever they trained that day
  // in its sport was something else, and counts as extra rather than as the
  // plan done. matchSessions agrees: a skipped session takes no activity.
  const plannedDays = new Set<string>();
  for (const s of sessions) {
    const week = weeks.get(weekOf(s.date))!;
    week.sessions.push(s);
    if (s.status === "completed" || s.status === "partial" || s.status === "missed" || s.status === "skipped") {
      week.counts[s.status]++;
    } else {
      week.counts.remaining++;
    }
    const min = estimateSessionMinutes(s);
    const due = s.date <= today;
    for (const t of [week, sportOf(week, s.discipline)]) {
      t.plannedMin += min;
      t.plannedKm += s.km;
      if (due) {
        t.dueMin += min;
        t.dueKm += s.km;
      }
    }
    if (!s.skipped) plannedDays.add(`${s.date}|${s.discipline}`);
  }

  for (const act of activities) {
    // The same day key matchSessions grades by.
    const day = act.start_date_local.split("T")[0];
    const d = getDiscipline(act);
    const week = weeks.get(weekOf(day));
    if (d === "other" || !week || day > today) continue;
    const min = act.moving_time / 60;
    const km = act.distance / 1000;
    const done = plannedDays.has(`${day}|${d}`);
    for (const t of [week, sportOf(week, d)]) {
      if (done) {
        t.doneMin += min;
        t.doneKm += km;
      } else {
        t.extraMin += min;
        t.extraKm += km;
      }
    }
  }

  const result = [...weeks.values()];
  for (const w of result) {
    roundSport(w);
    for (const sport of Object.values(w.sports)) roundSport(sport!);
  }
  return result;
}

function emptySport(): SportWeek {
  return { plannedMin: 0, plannedKm: 0, dueMin: 0, dueKm: 0, doneMin: 0, doneKm: 0, extraMin: 0, extraKm: 0 };
}

function roundSport(t: SportWeek) {
  for (const k of ["plannedMin", "dueMin", "doneMin", "extraMin"] as const) t[k] = Math.round(t[k]);
  for (const k of ["plannedKm", "dueKm", "doneKm", "extraKm"] as const) t[k] = Math.round(t[k] * 10) / 10;
}


/**
 * Planned km per discipline for the week starting `weekStart` (a Monday), with
 * the athlete's overrides applied: a session moved out of the week no longer
 * counts, one moved in does, and a removed (hidden) one never does. Skipped
 * sessions still count, for the same reason planWeeks keeps them.
 *
 * A discipline appears only when the plan prescribes distance for it that
 * week, so a duration-only or strength session leaves its sport out and the
 * caller falls back to whatever it shows without a target.
 */
export function plannedKmForWeek(
  trainingPlan: TrainingPlan | null,
  weekStart: string,
  overrides?: PlanOverrideMap,
): Partial<Record<TrainingDiscipline, number>> {
  const planned: Partial<Record<TrainingDiscipline, number>> = {};
  for (const s of applyPlanOverrides(planSessions(trainingPlan), overrides)) {
    if (s.hidden || s.km <= 0) continue;
    if (getWeekStart(new Date(s.date + "T12:00:00")) !== weekStart) continue;
    planned[s.discipline] = (planned[s.discipline] ?? 0) + s.km;
  }
  for (const d of Object.keys(planned) as TrainingDiscipline[]) {
    planned[d] = Math.round(planned[d]! * 10) / 10;
  }
  return planned;
}

export function getCurrentWeekSessions(
  trainingPlan: TrainingPlan | null,
  activities: StravaActivity[],
  overrides?: PlanOverrideMap,
  today: string = localToday(),
): SessionWithStatus[] {
  const currentWeek = getWeekStart(new Date(today + "T12:00:00"));
  return matchSessions(trainingPlan, activities, overrides, today).filter(
    (s) => getWeekStart(new Date(s.date + "T12:00:00")) === currentWeek,
  );
}

/**
 * Whole days from `today` to the race — negative once the race has passed.
 * Counted on UTC dates: two local noons either side of a DST change are 23 or
 * 25 hours apart, which Math.ceil turned into an extra day.
 */
function raceDayDelta(trainingPlan: TrainingPlan, today: string): number {
  return daysBetween(today, trainingPlan.raceDate);
}

// Takes a non-null plan by design: "days until race" is meaningless without
// one, so a caller has to establish the athlete has a plan before asking. There
// is no default here to fall through to.
//
// Clamped at zero on purpose — "days until" cannot sensibly go negative. That
// makes it the wrong thing to ask once the race is behind the athlete: it
// answers 0 forever, which is how the dashboard came to say "Race in 0 days"
// indefinitely after a race. Use racePhase() when the answer has to
// distinguish "race day" from "the plan is over".
export function daysUntilRace(
  trainingPlan: TrainingPlan,
  today: string = localToday(),
): number {
  return Math.max(0, raceDayDelta(trainingPlan, today));
}

/**
 * Where the athlete is relative to their goal race.
 *
 * A plan has a life cycle, and "upcoming" is only one third of it. Modelling
 * that as a single clamped number lost the difference between the morning of
 * the race and the month after it, so every surface that asked ended up
 * claiming the race was imminent forever.
 */
export type RacePhase =
  | { state: "upcoming"; days: number }
  | { state: "raceDay" }
  | { state: "complete"; days: number };

export function racePhase(
  trainingPlan: TrainingPlan,
  today: string = localToday(),
): RacePhase {
  const delta = raceDayDelta(trainingPlan, today);
  if (delta > 0) return { state: "upcoming", days: delta };
  if (delta === 0) return { state: "raceDay" };
  return { state: "complete", days: -delta };
}

export function isPlanComplete(
  trainingPlan: TrainingPlan,
  today: string = localToday(),
): boolean {
  return racePhase(trainingPlan, today).state === "complete";
}

/**
 * A session that looks like it was run, just not on its planned day.
 *
 * Grading matches a session to activities on the SAME date only, so a session
 * done a day early or late reads as missed while the run that satisfied it sits
 * unclaimed next to it. This finds those pairs so the coach can offer to move
 * the session onto the day it actually happened.
 */
export interface MisdatedSession {
  session: SessionWithStatus;
  /** The same-sport activity that looks like it satisfied it. */
  activity: { id: number; name: string; date: string; km: number; minutes: number };
  /** Days from planned to actual: -1 ran a day early, +1 a day late. */
  offsetDays: number;
  /**
   * `full` — the run covers the planned distance, so moving it completes the
   * session. `partial` — the athlete clearly set out to do this session and cut
   * it short (one such run in the real data is literally named "should have
   * been 15, became 8"). Moving it records that they trained and that the
   * session came up short, which is truer than leaving it as "missed".
   */
  confidence: "full" | "partial";
}

// One day either side, and no further. On the plan this was built against,
// widening to ±2, ±3 or even ±7 days found nothing a ±1 window had not already
// caught — every real case was an adjacent-day slip. A wider window only buys
// the chance of claiming an unrelated run for a session the athlete genuinely
// skipped, which is a worse error than leaving it marked missed.
const MISDATE_WINDOW_DAYS = 1;

// The same threshold matchSessions uses to call a session "completed". A run
// that would not have completed the session on the day cannot retro-complete it
// from a day away either.
const MISDATE_FULL_RATIO = 0.8;

// Below the completion bar but still plainly an attempt at the session rather
// than an unrelated outing. These are offered separately and never applied
// without the athlete accepting them, which is what makes the looser bar safe:
// a wrong suggestion costs one click to dismiss, while the alternative is
// leaving a session they actually ran marked as missed.
const MISDATE_PARTIAL_RATIO = 0.4;

export function findMisdatedSessions(
  trainingPlan: TrainingPlan | null,
  activities: StravaActivity[],
  overrides?: PlanOverrideMap,
  today: string = localToday(),
  customWorkouts: CustomWorkoutInput[] = [],
): MisdatedSession[] {
  if (!trainingPlan) return [];

  const graded = matchSessions(
    trainingPlan,
    activities,
    overrides,
    today,
    customWorkouts,
  );

  // Keyed by day and sport: a missed swim is only ever matched to a swim.
  const byDate = new Map<string, StravaActivity[]>();
  for (const act of activities) {
    const key = `${act.start_date_local.split("T")[0]}|${getDiscipline(act)}`;
    byDate.set(key, [...(byDate.get(key) ?? []), act]);
  }

  // An activity that already credits a session on its own date is spoken for.
  // Without this a single run could complete its own day's session AND be
  // offered as the rescue for the neighbouring day's.
  const claimed = new Set<number>();
  for (const s of graded) {
    for (const id of s.matchedActivityIds ?? []) claimed.add(id);
  }

  const found: MisdatedSession[] = [];

  // Earliest first, so when two missed sessions could both claim one run the
  // earlier session gets it rather than whichever happened to be iterated first.
  for (const session of [...graded].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    if (session.status !== "missed") continue;

    // Nearest day wins: a run the day after beats one two days before.
    const offsets: number[] = [];
    for (let d = 1; d <= MISDATE_WINDOW_DAYS; d++) offsets.push(-d, d);
    offsets.sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);

    let picked: { act: StravaActivity; offset: number; confidence: "full" | "partial" } | null =
      null;

    for (const offset of offsets) {
      const onDay = (
        byDate.get(`${shiftDays(session.date, offset)}|${session.discipline}`) ?? []
      ).filter((act) => !claimed.has(act.id));
      // Distance when the session prescribes it, time when it prescribes only
      // minutes, and nothing to go on otherwise.
      const ratio = (act: StravaActivity) =>
        session.km > 0
          ? act.distance / 1000 / session.km
          : session.durationMin
            ? act.moving_time / 60 / session.durationMin
            : 0;

      // A full match on this day beats a partial on this day; only if neither
      // exists do we look a day further out.
      const full = onDay.find((act) => ratio(act) >= MISDATE_FULL_RATIO);
      if (full) {
        picked = { act: full, offset, confidence: "full" };
        break;
      }
      const partial = onDay.find((act) => ratio(act) >= MISDATE_PARTIAL_RATIO);
      if (partial && !picked) picked = { act: partial, offset, confidence: "partial" };
    }

    if (!picked) continue;

    claimed.add(picked.act.id);
    found.push({
      session,
      activity: {
        id: picked.act.id,
        name: picked.act.name,
        date: picked.act.start_date_local.split("T")[0],
        km: Math.round((picked.act.distance / 1000) * 10) / 10,
        minutes: Math.round(picked.act.moving_time / 60),
      },
      offsetDays: picked.offset,
      confidence: picked.confidence,
    });
  }

  return found;
}

/** How a finished (or in-progress) plan actually went. */
export interface PlanAdherence {
  completed: number;
  partial: number;
  missed: number;
  skipped: number;
  /** Sessions not yet due — zero once the plan is over. */
  remaining: number;
  total: number;
  plannedKm: number;
  actualKm: number;
}

/**
 * Roll the per-session grades up into one summary.
 *
 * Deliberately derived from matchSessions rather than counted separately, so
 * the headline number can never disagree with the rows it summarises — and so
 * skips keep being counted apart from misses, which is the distinction the
 * coach prompt already leans on.
 */
export function planAdherence(
  trainingPlan: TrainingPlan | null,
  activities: StravaActivity[],
  overrides?: PlanOverrideMap,
  today: string = localToday(),
  customWorkouts: CustomWorkoutInput[] = [],
): PlanAdherence {
  const sessions = matchSessions(
    trainingPlan,
    activities,
    overrides,
    today,
    customWorkouts,
  );

  const a: PlanAdherence = {
    completed: 0, partial: 0, missed: 0, skipped: 0,
    remaining: 0, total: sessions.length, plannedKm: 0, actualKm: 0,
  };

  for (const s of sessions) {
    a.plannedKm += s.km;
    a.actualKm += s.actualKm ?? 0;
    if (s.status === "completed") a.completed++;
    else if (s.status === "partial") a.partial++;
    else if (s.status === "missed") a.missed++;
    else if (s.status === "skipped") a.skipped++;
    else a.remaining++; // today / upcoming
  }

  a.plannedKm = Math.round(a.plannedKm * 10) / 10;
  a.actualKm = Math.round(a.actualKm * 10) / 10;
  return a;
}
