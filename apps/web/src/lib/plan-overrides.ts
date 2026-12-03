import { daysBetween, isCalendarDate, isDateNear } from "@trihards/core";
import { and, desc, eq } from "drizzle-orm";
import { getDb, planOverrides, trainingPlans, type Db } from "@trihards/db";
import type { BatchItem } from "drizzle-orm/batch";
import {
  buildTrainingPlan,
  parseRawTrainingPlan,
  SESSION_TYPES,
  type SessionType,
} from "@trihards/core";
import type { PlanOverride, PlanOverrideMap } from "@trihards/core";
import { getActiveTrainingPlan } from "./training-plans";

export type { PlanOverride, PlanOverrideMap };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// How far the coach may move a session from its planned date.
const MAX_MOVE_DAYS = 60;

export interface OverrideInput {
  sessionId: string;
  originalDate: string;
  newDate: string;
  reason?: string;
  hidden?: boolean;
  skipped?: boolean;
  skipReason?: string;
  name?: string;
  type?: SessionType;
  km?: number;
  durationMin?: number;
}

const MAX_NAME_LENGTH = 200;
// Both free-text reasons go to the coach verbatim, so they are capped the same
// way: long enough for a sentence of context, short enough not to be a prompt.
const MAX_REASON_LENGTH = 300;

function isSessionType(value: unknown): value is SessionType {
  return (
    typeof value === "string" && (SESSION_TYPES as readonly string[]).includes(value)
  );
}

export function validateOverrideInput(input: unknown): OverrideInput {
  const o = input as Record<string, unknown>;
  if (!o || typeof o !== "object") throw new Error("Invalid input");
  if (typeof o.sessionId !== "string" || o.sessionId.length === 0)
    throw new Error("sessionId required");
  if (typeof o.originalDate !== "string" || !DATE_RE.test(o.originalDate))
    throw new Error("originalDate must be YYYY-MM-DD");
  // The date a session moves to has to exist ("2026-02-31" has the right
  // shape) and be near today: it feeds day-by-day loops, so a year-9999 date
  // must not be storable.
  if (!isDateNear(o.newDate, 400, 800))
    throw new Error("newDate must be a real date, YYYY-MM-DD, within about two years of today");
  if (o.hidden !== undefined && typeof o.hidden !== "boolean")
    throw new Error("hidden must be a boolean");
  if (o.skipped !== undefined && typeof o.skipped !== "boolean")
    throw new Error("skipped must be a boolean");

  // Base-field edits are all optional. Undefined means "leave the plan's value
  // alone"; a supplied value must be well-formed, since it is rendered to the
  // athlete and fed to the coach.
  if (o.name !== undefined && (typeof o.name !== "string" || o.name.trim().length === 0))
    throw new Error("name must be a non-empty string");
  if (o.type !== undefined && !isSessionType(o.type))
    throw new Error(`type must be one of: ${SESSION_TYPES.join(", ")}`);
  if (
    o.km !== undefined &&
    (typeof o.km !== "number" || !Number.isFinite(o.km) || o.km < 0)
  )
    throw new Error("km must be a non-negative number");
  if (
    o.durationMin !== undefined &&
    (typeof o.durationMin !== "number" || !Number.isFinite(o.durationMin) || o.durationMin < 0 || o.durationMin > 1000)
  )
    throw new Error("durationMin must be between 0 and 1000 minutes");

  return {
    sessionId: o.sessionId,
    originalDate: o.originalDate,
    newDate: o.newDate,
    reason:
      typeof o.reason === "string" ? o.reason.slice(0, MAX_REASON_LENGTH) : undefined,
    hidden: typeof o.hidden === "boolean" ? o.hidden : undefined,
    skipped: typeof o.skipped === "boolean" ? o.skipped : undefined,
    // A whitespace-only reason collapses to "none given" rather than being
    // stored, so the coach's prompt never renders a dangling "because".
    skipReason:
      typeof o.skipReason === "string" && o.skipReason.trim().length > 0
        ? o.skipReason.trim().slice(0, MAX_REASON_LENGTH)
        : undefined,
    name: typeof o.name === "string" ? o.name.trim().slice(0, MAX_NAME_LENGTH) : undefined,
    type: isSessionType(o.type) ? o.type : undefined,
    km: typeof o.km === "number" ? o.km : undefined,
    durationMin: typeof o.durationMin === "number" ? Math.round(o.durationMin) : undefined,
  };
}

/** Session id -> the training_plans row it comes from, for the athlete's current schedule. */
export type SessionPlanMap = Map<string, string>;

/**
 * Which plan each session on the athlete's schedule belongs to.
 *
 * The schedule is the newest plan plus, when one was still running, the older
 * plan's sessions before the new start (see getActiveTrainingPlan). So: the
 * newest plan's sessions are its own, and the plan before it owns the ones
 * dated before the new start. Whether that older plan really overlapped only
 * decides whether its sessions are shown; when they are not, no override can
 * reach them anyway, so it is not re-checked here.
 */
export async function sessionPlanIds(userId: string): Promise<SessionPlanMap> {
  const db = getDb();
  const rows = await db
    .select()
    .from(trainingPlans)
    .where(eq(trainingPlans.userId, userId))
    .orderBy(desc(trainingPlans.createdAt), desc(trainingPlans.id))
    .limit(2);
  const map: SessionPlanMap = new Map();
  const [latest, before] = rows;
  const sessionsOf = (row: (typeof rows)[number]) => {
    try {
      return buildTrainingPlan(parseRawTrainingPlan(row)).sessions;
    } catch {
      return []; // An unreadable plan has no sessions on the schedule either.
    }
  };
  if (latest) for (const s of sessionsOf(latest)) map.set(s.id, latest.id);
  if (latest && before) {
    for (const s of sessionsOf(before)) {
      if (s.date < latest.startDate && !map.has(s.id)) map.set(s.id, before.id);
    }
  }
  return map;
}

/**
 * The athlete's overrides that apply to their current schedule.
 *
 * Session ids are slugs of (date, name), so a newly uploaded plan can contain
 * a session whose id an override on an older plan already holds. An override
 * written for one plan (plan_id set) applies only to that plan's session;
 * rows from before plan_id existed (null) keep matching by id alone.
 *
 * Pass `sessionPlans` when the caller already has it; otherwise it is read.
 */
export async function getOverrides(
  userId: string,
  sessionPlans?: SessionPlanMap,
): Promise<PlanOverrideMap> {
  const db = getDb();
  const [rows, plans] = await Promise.all([
    db.select().from(planOverrides).where(eq(planOverrides.userId, userId)),
    sessionPlans ?? sessionPlanIds(userId),
  ]);
  const map: PlanOverrideMap = {};
  for (const row of rows) {
    if (row.planId !== null && plans.get(row.sessionId) !== row.planId) continue;
    map[row.sessionId] = {
      sessionId: row.sessionId,
      originalDate: row.originalDate,
      newDate: row.newDate,
      movedAt: new Date(row.movedAt * 1000).toISOString(),
      reason: row.reason ?? undefined,
      hidden: row.hidden,
      skipped: row.skipped,
      skipReason: row.skipReason ?? undefined,
      name: row.name ?? undefined,
      type: (row.type as SessionType | null) ?? undefined,
      km: row.km ?? undefined,
      durationMin: row.durationMin ?? undefined,
    };
  }
  return map;
}

/**
 * Write (or clear) one session's override. The row records the plan the
 * session belongs to, so it never applies to a later plan's session that
 * happens to share the id. `planId` defaults to the plan that owns the
 * session on the athlete's current schedule.
 */
/** True when a write would record nothing: the row is deleted instead. */
function recordsNothing(input: OverrideInput): boolean {
  // "Nothing" means the date is back where the plan put it, the session isn't
  // hidden or skipped, AND no base field is edited — without that last clause,
  // renaming a session without also moving it would delete the row that holds
  // the rename. Un-skipping is therefore the same call with `skipped: false`,
  // which clears the row when nothing else is recorded on it.
  const editsBaseFields =
    input.name !== undefined ||
    input.type !== undefined ||
    input.km !== undefined ||
    input.durationMin !== undefined;
  return input.newDate === input.originalDate && !input.hidden && !input.skipped && !editsBaseFields;
}

/**
 * The one statement that records an override: a delete when it records
 * nothing, otherwise an upsert stamped with the plan that owns the session.
 * Exported so a caller can put it in a `db.batch` (see suggestions.ts) without
 * keeping its own copy of the row shape.
 */
export function overrideWrite(
  db: Db,
  userId: string,
  input: OverrideInput,
  planId: string | null,
  movedAt: number = Math.floor(Date.now() / 1000),
): BatchItem<"sqlite"> {
  if (recordsNothing(input)) {
    return db
      .delete(planOverrides)
      .where(and(eq(planOverrides.userId, userId), eq(planOverrides.sessionId, input.sessionId)));
  }
  const skipped = input.skipped ?? false;
  const fields = {
    originalDate: input.originalDate,
    newDate: input.newDate,
    movedAt,
    reason: input.reason,
    hidden: input.hidden ?? false,
    skipped,
    // Dropped along with the skip, so an un-skip cannot leave a stale reason
    // behind for the next skip to inherit.
    skipReason: skipped ? (input.skipReason ?? null) : null,
    name: input.name ?? null,
    type: input.type ?? null,
    km: input.km ?? null,
    durationMin: input.durationMin ?? null,
    planId,
  };
  return db
    .insert(planOverrides)
    .values({ userId, sessionId: input.sessionId, ...fields })
    .onConflictDoUpdate({ target: [planOverrides.userId, planOverrides.sessionId], set: fields });
}

export async function setOverride(
  userId: string,
  input: OverrideInput,
  planId?: string | null,
): Promise<PlanOverride | null> {
  const db = getDb();
  if (recordsNothing(input)) {
    await overrideWrite(db, userId, input, null);
    return null;
  }
  const hidden = input.hidden ?? false;
  const skipped = input.skipped ?? false;
  const owner =
    planId !== undefined ? planId : ((await sessionPlanIds(userId)).get(input.sessionId) ?? null);
  const movedAt = Math.floor(Date.now() / 1000);
  await overrideWrite(db, userId, input, owner, movedAt);

  return {
    sessionId: input.sessionId,
    originalDate: input.originalDate,
    newDate: input.newDate,
    movedAt: new Date(movedAt * 1000).toISOString(),
    reason: input.reason,
    hidden,
    skipped,
    skipReason: skipped ? input.skipReason : undefined,
    name: input.name,
    type: input.type,
    km: input.km,
    durationMin: input.durationMin,
  };
}

export async function clearOverride(userId: string, sessionId: string): Promise<boolean> {
  const db = getDb();
  const deleted = await db
    .delete(planOverrides)
    .where(and(eq(planOverrides.userId, userId), eq(planOverrides.sessionId, sessionId)))
    .returning({ sessionId: planOverrides.sessionId });
  return deleted.length > 0;
}

/**
 * Move one plan session onto a different date on the athlete's behalf.
 *
 * Exists so the coach's move_session tool does not have to reach for the plan
 * itself: the override row is keyed by the session's ORIGINAL plan date, which
 * only the plan knows, and a tool handler that guessed it would write a row
 * that silently fails to match the session it meant to move.
 *
 * Validates that the session actually belongs to this athlete's active plan.
 * The tool's arguments are model-generated, so a hallucinated id must be
 * rejected here rather than persisted as an override for a session that does
 * not exist.
 */
export async function moveSession(
  userId: string,
  sessionId: string,
  newDate: string,
  reason?: string,
): Promise<{ name: string; from: string; to: string }> {
  const active = await getActiveTrainingPlan(userId);
  const plan = active?.plan;
  if (!plan) throw new Error("This athlete has no training plan");

  const session = plan.sessions.find((s) => s.id === sessionId);
  if (!session) throw new Error(`No session with id ${sessionId} in this plan`);
  // The coach reschedules within a few weeks. A date far from the session's
  // own would move it out of the athlete's sight.
  if (!isCalendarDate(newDate) || Math.abs(daysBetween(session.date, newDate)) > MAX_MOVE_DAYS) {
    throw new Error(
      `new_date must be a real date within ${MAX_MOVE_DAYS} days of the session's own date (${session.date})`,
    );
  }

  // A move changes the date and nothing else: whatever the athlete already set
  // on this session (a rename, a changed distance, a skip) is kept rather than
  // reset by the upsert.
  const existing = (await getOverrides(userId))[sessionId];
  const input = validateOverrideInput({
    sessionId,
    originalDate: session.date,
    newDate,
    reason,
    hidden: existing?.hidden,
    skipped: existing?.skipped,
    skipReason: existing?.skipReason,
    name: existing?.name,
    type: existing?.type,
    km: existing?.km,
    durationMin: existing?.durationMin,
  });
  await setOverride(userId, input);

  return { name: session.name, from: session.date, to: newDate };
}
