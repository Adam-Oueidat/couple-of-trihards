import { and, asc, count, eq } from "drizzle-orm";
import { getDb, goals, type Goal } from "@trihards/db";

export type { Goal };

export async function getGoals(userId: string): Promise<Goal[]> {
  const db = getDb();
  return db.select().from(goals).where(eq(goals.userId, userId)).orderBy(asc(goals.createdAt));
}

/** Goals an athlete may keep, active and archived together. */
export const MAX_GOALS = 50;

export async function addGoal(userId: string, text: unknown): Promise<Goal> {
  if (typeof text !== "string" || text.trim().length === 0 || text.length > 300) {
    throw new Error("Goal text is required (max 300 chars)");
  }
  const db = getDb();
  // Every goal is written into each coach prompt, so their number is capped.
  const [{ total }] = await db.select({ total: count() }).from(goals).where(eq(goals.userId, userId));
  if (total >= MAX_GOALS) {
    throw new Error(`You can keep at most ${MAX_GOALS} goals; delete an old one first`);
  }
  const [row] = await db
    .insert(goals)
    .values({ id: crypto.randomUUID(), userId, text: text.trim() })
    .returning();
  return row;
}

/** Archives a goal (keeping it to look back on) or restores it to active. */
export async function setGoalArchived(
  userId: string,
  id: string,
  archived: boolean,
): Promise<Goal | null> {
  const db = getDb();
  const [row] = await db
    .update(goals)
    .set({ archivedAt: archived ? Math.floor(Date.now() / 1000) : null })
    .where(and(eq(goals.id, id), eq(goals.userId, userId)))
    .returning();
  return row ?? null;
}

export async function deleteGoal(userId: string, id: string): Promise<boolean> {
  const db = getDb();
  const deleted = await db
    .delete(goals)
    .where(and(eq(goals.id, id), eq(goals.userId, userId)))
    .returning({ id: goals.id });
  return deleted.length > 0;
}
