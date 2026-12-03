import { isDateNear } from "@trihards/core";
import {
  TRAINING_HISTORY_WEEKS,
  THRESHOLD_EVIDENCE_DAYS,
  BLOCK_DAYS,
  bucketHistogram,
  calcTrainingLoad,
  expectedLoadByDay,
  findScheduleConflicts,
  observedMaxHr,
  resolveZoneModel,
  scheduledSessions,
  sessionNote,
  shiftDays,
  sumHistograms,
  weekdayOf,
  type ConflictAction,
  type SuggestedSession,
  type SuggestInput,
  type SuggestionKind,
} from "@trihards/core";
import {
  getActivitiesWithDailySync,
  getAthleteDetail,
  getAthleteZones,
  type StravaIdentity,
} from "./strava";
import { getActiveTrainingPlan } from "./training-plans";
import type { BatchItem } from "drizzle-orm/batch";
import { and, eq } from "drizzle-orm";
import { customWorkouts, getDb } from "@trihards/db";
import { getOverrides, overrideWrite, sessionPlanIds, validateOverrideInput } from "./plan-overrides";
import { assertRoomForWorkouts, getWorkouts, validateWorkoutInput, workoutInsert, type CustomWorkout } from "./workouts";
import { getQualityProfiles } from "./quality-scan";
import { getNotes, ruledOutFrom } from "./brain-notes";
import { resolveToday } from "./coach-dates";

/**
 * Everything the suggester reads, for the day being planned.
 *
 * Shared by the ranking and by the add-to-calendar flow, so the clashes an
 * athlete is asked to confirm are computed from exactly the state the ranking
 * saw. `requested` is only honoured from today onward: a day that has already
 * gone cannot be acted on.
 */
const MAX_LOOKAHEAD_DAYS = 400;

export async function loadSuggestInput(
  identity: StravaIdentity,
  requested: string | null,
): Promise<SuggestInput & { today: string; date: string }> {
  const synced = getActivitiesWithDailySync(identity, TRAINING_HISTORY_WEEKS);
  const [{ activities }, active, overrides, workouts, profiles, zones, athlete, notes] =
    await Promise.all([
      synced,
      getActiveTrainingPlan(identity.userId),
      getOverrides(identity.userId),
      getWorkouts(identity.userId),
      // Only the window anything here reads: the threshold estimate's evidence
      // window (the same bound buildTrainingContext uses), which also covers
      // the zone mix's block and the rep library. Today comes from the
      // activities, so this one read waits for them.
      synced.then(({ activities }) =>
        getQualityProfiles(
          identity.userId,
          shiftDays(resolveToday(undefined, activities), -THRESHOLD_EVIDENCE_DAYS),
        ),
      ),
      getAthleteZones(identity).catch(() => null),
      getAthleteDetail(identity).catch(() => null),
      getNotes(identity.userId),
    ]);

  const today = resolveToday(undefined, activities);
  // Looking ahead is for "what about Thursday": a real date, today or later,
  // and no further out than a plan runs.
  const date =
    isDateNear(requested, 0, MAX_LOOKAHEAD_DAYS) && requested >= today ? requested : today;
  const plan = active?.plan ?? null;

  const zoneModel = resolveZoneModel(zones, observedMaxHr(activities));

  // Measured time in zone over the recent block, when a scan has produced it.
  // Only trustworthy traces vote — a session whose strap dropped for half the
  // run would understate a zone and could talk the ranking out of a real gap.
  const mixFrom = shiftDays(today, -(BLOCK_DAYS - 1));
  const usable = profiles.filter(
    (p) => p.hrSeconds && p.date >= mixFrom && (p.hrCoverage ?? 0) >= 0.8,
  );
  const zoneSeconds =
    usable.length > 0
      ? bucketHistogram(sumHistograms(usable.map((p) => p.hrSeconds!)), zoneModel).seconds
      : null;

  // Form on the day being planned, not today: whatever is on the calendar in
  // between is load the athlete will be carrying by then.
  const sessions = scheduledSessions({ plan, activities, overrides, customWorkouts: workouts, today });
  const expected = expectedLoadByDay(sessions, workouts, today, date);

  return {
    activities,
    trainingLoad: calcTrainingLoad(activities, date, expected),
    plan,
    overrides,
    customWorkouts: workouts,
    profiles,
    zones: zoneModel,
    zoneSeconds,
    athlete: { ftp: athlete?.ftp ?? null, weight: athlete?.weight ?? null },
    // What the athlete told the coach they cannot do (the brain's standing
    // notes), so these rules never suggest a sport the coach knows is off.
    ruledOut: ruledOutFrom(notes),
    today,
    date,
  };
}

const KINDS: readonly SuggestionKind[] = [
  "rest",
  "recovery",
  "easy",
  "long",
  "tempo",
  "intervals",
  "vo2",
];

/**
 * A suggested session posted back by the client. Only the fields that decide
 * clashes and what is written to the calendar are checked; the rest is display.
 */
export function validateSuggestedSession(input: unknown): SuggestedSession {
  const s = input as Record<string, unknown>;
  if (!s || typeof s !== "object") throw new Error("session required");
  if (!KINDS.includes(s.kind as SuggestionKind)) throw new Error("unknown session kind");
  const workout = validateWorkoutInput({ ...s, date: "2000-01-01" });
  // The suggestion engine only proposes swim, ride and run sessions.
  if (workout.discipline === "strength") throw new Error("unknown session discipline");
  const steps = Array.isArray(s.steps)
    ? s.steps
        .filter(
          (x): x is { label: string; detail: string } =>
            !!x && typeof x.label === "string" && typeof x.detail === "string",
        )
        .slice(0, 12)
    : [];
  return {
    name: workout.name,
    discipline: workout.discipline,
    kind: s.kind as SuggestionKind,
    distanceKm: workout.distanceKm,
    durationMin: workout.durationMin ?? 0,
    steps,
    // The profile is for drawing the card, and nothing posted back draws or
    // stores it — so it is dropped rather than validated.
    blocks: [],
    threshold: { kind: "effort" },
    summary: typeof s.summary === "string" ? s.summary.slice(0, 500) : "",
  };
}

export type Resolutions = Record<string, ConflictAction>;

export function validateResolutions(input: unknown): Resolutions {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid resolutions");
  const out: Resolutions = {};
  for (const [id, action] of Object.entries(input as Record<string, unknown>)) {
    if (action !== "move" && action !== "ease" && action !== "replace" && action !== "keep") {
      throw new Error(`Unknown action for ${id}`);
    }
    out[id] = action;
  }
  return out;
}

export class StaleConflictError extends Error {}

export interface AcceptResult {
  workout: CustomWorkout;
  /** One line per change made, for the athlete to read back. */
  changes: string[];
}

function sessionInput(session: SuggestedSession, date: string) {
  return {
    date,
    discipline: session.discipline,
    name: session.name,
    distanceKm: session.distanceKm,
    durationMin: session.durationMin || undefined,
    notes: sessionNote(session),
  };
}

/**
 * Put `session` on the calendar and apply the changes the athlete confirmed.
 *
 * The clashes are recomputed here rather than trusted from the client, and a
 * choice is honoured only if it is still on offer: the calendar may have
 * changed since the athlete was asked, and a move target picked against the
 * old calendar could land on a new clash.
 */
export async function acceptSuggestion(
  userId: string,
  input: SuggestInput & { date: string },
  session: SuggestedSession,
  resolutions: Resolutions,
): Promise<AcceptResult> {
  const conflicts = findScheduleConflicts(input, session);

  const plan = conflicts.map((c) => {
    // Every clash needs an answer the athlete actually gave. One they were
    // never shown (it appeared after they were asked) is not quietly "kept".
    const action = resolutions[c.sessionId];
    const option = c.options.find((o) => o.action === action);
    if (!action || !option) {
      throw new StaleConflictError(
        `Your calendar changed around "${c.name}". Look at the options again.`,
      );
    }
    return { conflict: c, option };
  });

  // Everything the athlete confirmed lands in one batch, which libsql runs as
  // one transaction: a failure part-way never leaves the session added with
  // only some of the clashes it caused dealt with.
  await assertRoomForWorkouts(userId, 1 + plan.filter((p) => p.option.action === "ease" && p.option.replacement).length);
  const db = getDb();
  const writes: BatchItem<"sqlite">[] = [];
  const addWrite = workoutInsert(db, userId, validateWorkoutInput(sessionInput(session, input.date)), "athlete");
  const changes: string[] = [`Added ${session.name} on ${weekdayOf(input.date)}.`];

  const pickedOn = `${session.name} on ${weekdayOf(input.date)}`;
  // Overrides are stamped with the plan that owns their session, the same as
  // setOverride does, so a later plan never inherits them.
  const owners = plan.some(({ conflict, option }) => conflict.source === "plan" && option.action !== "keep")
    ? await sessionPlanIds(userId)
    : null;
  for (const { conflict: c, option } of plan) {
    if (option.action === "keep") continue;

    if (c.source === "plan") {
      // Rebuild the whole row: the override write sets every field, so anything
      // the athlete already changed on this session (a rename, an earlier move)
      // has to be carried over or it would be wiped.
      const existing = input.overrides?.[c.sessionId];
      const base = {
        sessionId: c.sessionId,
        originalDate: c.originalDate,
        newDate: existing?.newDate ?? c.originalDate,
        reason: existing?.reason,
        hidden: existing?.hidden,
        skipped: existing?.skipped,
        skipReason: existing?.skipReason,
        name: existing?.name,
        type: existing?.type,
        km: existing?.km,
      };
      if (option.action === "move") {
        writes.push(
          overrideWrite(
            db,
            userId,
            validateOverrideInput({
              ...base,
              newDate: option.newDate,
              reason: `Moved to leave an easy day after ${pickedOn}`,
            }),
            owners?.get(c.sessionId) ?? null,
          ),
        );
        changes.push(`Moved ${c.name} to ${weekdayOf(option.newDate!)}.`);
      } else {
        writes.push(
          overrideWrite(
            db,
            userId,
            validateOverrideInput({
              ...base,
              skipped: true,
              skipReason:
                option.action === "replace"
                  ? `Replaced by ${session.name}`
                  : `Swapped for an easy day after ${pickedOn}`,
            }),
            owners?.get(c.sessionId) ?? null,
          ),
        );
        changes.push(`Marked ${c.name} as skipped.`);
      }
    } else if (option.action === "move") {
      writes.push(
        db
          .update(customWorkouts)
          .set({ date: option.newDate })
          .where(and(eq(customWorkouts.id, c.sessionId), eq(customWorkouts.userId, userId))),
      );
      changes.push(`Moved ${c.name} to ${weekdayOf(option.newDate!)}.`);
    } else {
      writes.push(
        db.delete(customWorkouts).where(and(eq(customWorkouts.id, c.sessionId), eq(customWorkouts.userId, userId))),
      );
      changes.push(`Removed ${c.name} from your calendar.`);
    }

    if (option.action === "ease" && option.replacement) {
      writes.push(workoutInsert(db, userId, validateWorkoutInput(sessionInput(option.replacement, c.date)), "athlete"));
      changes.push(`Added ${option.replacement.name} on ${weekdayOf(c.date)}.`);
    }
  }

  const [added] = await db.batch([addWrite, ...writes]);
  const [workout] = added as CustomWorkout[];
  return { workout, changes };
}
