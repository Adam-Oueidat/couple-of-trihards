import { and, desc, eq, getTableColumns, sql, type SQL } from "drizzle-orm";
import { getDb, trainingPlans, type Db, type TrainingPlanRow } from "@trihards/db";
import {
  buildTrainingPlan,
  createLogger,
  parseRawTrainingPlan,
  type RawTrainingPlan,
  type TrainingPlan,
} from "@trihards/core";

const log = createLogger("training-plans");

/** Plan metadata for list/header UI — everything except the session array. */
export interface PlanSummary {
  id: string;
  name: string;
  source: string;
  discipline: string;
  startDate: string;
  raceDate: string;
  raceName: string;
  sessionCount: number;
  /** Unix seconds. */
  createdAt: number;
  isActive: boolean;
}

export interface ActiveTrainingPlan {
  summary: PlanSummary;
  plan: TrainingPlan;
}

function rowToRawPlan(row: TrainingPlanRow): RawTrainingPlan {
  return {
    name: row.name,
    source: row.source,
    discipline: row.discipline,
    startDate: row.startDate,
    raceDate: row.raceDate,
    raceName: row.raceName,
    sessions: row.sessions,
  };
}

export function rowToSummary(row: TrainingPlanRow, isActive: boolean): PlanSummary {
  return {
    id: row.id,
    name: row.name,
    source: row.source,
    discipline: row.discipline,
    startDate: row.startDate,
    raceDate: row.raceDate,
    raceName: row.raceName,
    sessionCount: row.sessions.length,
    createdAt: row.createdAt,
    isActive,
  };
}

// Newest upload wins. Ordering by (created_at, id) descending keeps the choice
// deterministic even when two uploads land inside the same second.
async function latestRow(userId: string): Promise<TrainingPlanRow | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(trainingPlans)
    .where(eq(trainingPlans.userId, userId))
    .orderBy(desc(trainingPlans.createdAt), desc(trainingPlans.id))
    .limit(1);
  return row ?? null;
}

/**
 * The plan this athlete's calendar, plan tab, and coach read — or `null` when
 * they have not uploaded one.
 *
 * There is deliberately no fallback plan. An athlete without a plan of their
 * own has no plan: serving the bundled Runna plan here is what put one
 * athlete's sessions ("Drop Set" intervals) into another athlete's coaching,
 * and a corrupt stored row degrades to "no plan" for the same reason.
 */
/**
 * The plan before the latest one, when it was still running on the day the
 * latest one was saved: its sessions up to the new start stay the athlete's
 * schedule, whether it overlapped the new plan or ended the day before it.
 * A plan that had already finished contributes nothing.
 */
async function overlappedPredecessor(userId: string, latest: TrainingPlanRow): Promise<TrainingPlan | null> {
  return (await overlappedPredecessorRow(userId, latest))?.plan ?? null;
}

async function overlappedPredecessorRow(
  userId: string,
  latest: TrainingPlanRow,
): Promise<{ row: TrainingPlanRow; raw: RawTrainingPlan; plan: TrainingPlan } | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(trainingPlans)
    .where(eq(trainingPlans.userId, userId))
    .orderBy(desc(trainingPlans.createdAt), desc(trainingPlans.id))
    .limit(1)
    .offset(1);
  if (!row) return null;
  try {
    const raw = parseRawTrainingPlan(rowToRawPlan(row));
    const plan = buildTrainingPlan(raw);
    const end = plan.sessions[plan.sessions.length - 1]?.date ?? plan.raceDate;
    const savedOn = new Date(latest.createdAt * 1000).toISOString().slice(0, 10);
    return end >= savedOn && plan.startDate < latest.startDate ? { row, raw, plan } : null;
  } catch {
    return null;
  }
}

export async function getActiveTrainingPlan(
  userId: string,
): Promise<ActiveTrainingPlan | null> {
  const row = await latestRow(userId);
  if (!row) return null;

  try {
    // Re-validate on read: the JSON column may have been written by an older
    // version of the app, and a malformed plan must not break the dashboard.
    const raw = parseRawTrainingPlan(rowToRawPlan(row));
    const plan = buildTrainingPlan(raw);
    // "The old plan ends when the new one starts": its sessions before the new
    // start carry on, so the weeks in between are not left empty. Session ids
    // are unchanged, so the athlete's edits to them still apply.
    const before = await overlappedPredecessor(userId, row);
    if (before) {
      const carried = before.sessions.filter((s) => s.date < plan.startDate);
      const sports = new Set([...carried, ...plan.sessions].map((s) => s.discipline));
      return {
        summary: rowToSummary(row, true),
        plan: {
          ...plan,
          discipline: sports.size > 1 ? "multi" : plan.discipline,
          startDate: before.startDate,
          sessions: [...carried, ...plan.sessions],
        },
      };
    }
    return { summary: rowToSummary(row, true), plan };
  } catch (err) {
    log.error("stored plan failed validation; treating this athlete as having no plan", {
      userId,
      planId: row.id,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * The most recent plan whose race is already behind the athlete, or null.
 *
 * "My previous plan" is deliberately read as "the last one I finished", not
 * "the one before the current upload". An athlete who uploaded a new block the
 * day after their race wants the race they just ran summarised, and an athlete
 * mid-plan wants the one before it — both are the newest plan with a race date
 * in the past. Uploads are append-only, so walking them newest-first and taking
 * the first finished one answers that in one query.
 *
 * Rows that fail validation are skipped rather than throwing, for the same
 * reason getActiveTrainingPlan degrades to "no plan": a plan written by an
 * older version of the app must not take the dashboard down with it.
 */
export async function getLatestFinishedPlan(
  userId: string,
  today: string,
): Promise<ActiveTrainingPlan | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(trainingPlans)
    .where(eq(trainingPlans.userId, userId))
    .orderBy(desc(trainingPlans.createdAt), desc(trainingPlans.id));

  for (const [i, row] of rows.entries()) {
    if (row.raceDate >= today) continue;
    try {
      const raw = parseRawTrainingPlan(rowToRawPlan(row));
      return { summary: rowToSummary(row, i === 0), plan: buildTrainingPlan(raw) };
    } catch (err) {
      log.error("stored plan failed validation; skipping it in the recap", {
        userId,
        planId: row.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return null;
}

/** Every plan this athlete has uploaded, newest first. */
export async function listTrainingPlans(userId: string): Promise<PlanSummary[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(trainingPlans)
    .where(eq(trainingPlans.userId, userId))
    .orderBy(desc(trainingPlans.createdAt), desc(trainingPlans.id));
  return rows.map((row, i) => rowToSummary(row, i === 0));
}

/**
 * Persist a validated plan for this athlete. Uploads are append-only — the
 * previous plan is kept and simply stops being the active one — so a mistaken
 * upload is undone by deleting the new row, not by re-uploading the old file.
 */
export async function saveTrainingPlan(
  userId: string,
  input: unknown,
): Promise<PlanSummary> {
  const raw = parseRawTrainingPlan(input);
  const [row] = await trainingPlanInsert(getDb(), trainingPlanRow(userId, raw)).returning();
  log.info("training plan saved", {
    userId,
    planId: row.id,
    sessions: raw.sessions.length,
  });
  return rowToSummary(row, true);
}

/** Every column of a training_plans row, filled in. */
export type TrainingPlanInsert = Required<typeof trainingPlans.$inferInsert>;

/**
 * The one row a validated plan is stored as. Every column is filled here —
 * the id and the timestamp too — so the same row can go through a plain
 * insert (`trainingPlanInsert`) or a guarded one (`trainingPlanInsertIf`).
 * Callers that write plans in their own `db.batch` build the row here rather
 * than keeping a copy of its shape (see plan-drafts.ts).
 */
export function trainingPlanRow(
  userId: string,
  raw: RawTrainingPlan,
  id: string = crypto.randomUUID(),
  createdAt: number = Math.floor(Date.now() / 1000),
): TrainingPlanInsert {
  return {
    id,
    userId,
    name: raw.name,
    source: raw.source,
    discipline: raw.discipline as "swim" | "ride" | "run" | "multi",
    startDate: raw.startDate,
    raceDate: raw.raceDate,
    raceName: raw.raceName,
    sessions: raw.sessions,
    createdAt,
  };
}

/** Inserts a plan row, as a statement for a batch or to await. */
export function trainingPlanInsert(db: Db, row: TrainingPlanInsert) {
  return db.insert(trainingPlans).values(row);
}

/**
 * Inserts a plan row only when `condition` holds, checked in the same
 * statement (`insert … select … where`), so a batch can make the insert
 * depend on another row's state. The values are bound through each column,
 * in the table's column order, so they are encoded exactly as `.values()`
 * would encode them (the sessions as JSON).
 */
export function trainingPlanInsertIf(db: Db, row: TrainingPlanInsert, condition: SQL) {
  const values = Object.entries(getTableColumns(trainingPlans)).map(([key, column]) =>
    sql.param(row[key as keyof TrainingPlanInsert], column),
  );
  return db.insert(trainingPlans).select(sql`select ${sql.join(values, sql`, `)} where ${condition}`);
}

export interface StoredPlan {
  id: string;
  raw: RawTrainingPlan;
}

/**
 * The plans behind the athlete's schedule exactly as stored: the latest one,
 * and the one before it when its sessions carry on until the latest starts.
 * What coach adjustments read and rewrite.
 */
export async function getAdjustablePlans(
  userId: string,
): Promise<{ latest: StoredPlan; carried: StoredPlan | null } | null> {
  const row = await latestRow(userId);
  if (!row) return null;
  try {
    const latest = { id: row.id, raw: parseRawTrainingPlan(rowToRawPlan(row)) };
    const before = await overlappedPredecessorRow(userId, row);
    return { latest, carried: before ? { id: before.row.id, raw: before.raw } : null };
  } catch {
    return null;
  }
}

/** Replaces a plan's sessions (and its discipline, which can become "multi"). */
export async function replacePlanSessions(userId: string, planId: string, raw: RawTrainingPlan): Promise<void> {
  await planSessionsUpdate(getDb(), userId, planId, parseRawTrainingPlan(raw));
}

/**
 * The write behind replacePlanSessions, as a statement for a batch: `raw`
 * must already be validated. `condition`, when given, is ANDed into the
 * WHERE, so the rewrite only lands while it holds (see plan-adjustments.ts).
 */
export function planSessionsUpdate(db: Db, userId: string, planId: string, raw: RawTrainingPlan, condition?: SQL) {
  return db
    .update(trainingPlans)
    .set({ sessions: raw.sessions, discipline: raw.discipline as "swim" | "ride" | "run" | "multi" })
    .where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, userId), condition));
}

export async function deleteTrainingPlan(
  userId: string,
  id: string,
): Promise<boolean> {
  const db = getDb();
  const deleted = await db
    .delete(trainingPlans)
    .where(and(eq(trainingPlans.id, id), eq(trainingPlans.userId, userId)))
    .returning({ id: trainingPlans.id });
  return deleted.length > 0;
}
