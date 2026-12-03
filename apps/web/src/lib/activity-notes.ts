import { and, eq } from "drizzle-orm";
import { activityNotes, getDb } from "@trihards/db";

// The athlete's private note on one of their activities: why the session went
// the way it did, in their words. Server only. It never goes to Strava; the
// coach analysis of the activity reads it (see notePromptSection), and the
// note route hands it to learnFromAthlete when it changes.

export const MAX_ACTIVITY_NOTE_CHARS = 2000;

export interface ActivityNote {
  activityId: string;
  text: string;
  // Unix seconds the text last changed.
  updatedAt: number;
}

export async function getActivityNote(
  userId: string,
  activityId: string,
): Promise<ActivityNote | null> {
  const [row] = await getDb()
    .select()
    .from(activityNotes)
    .where(and(eq(activityNotes.userId, userId), eq(activityNotes.activityId, activityId)));
  if (!row) return null;
  return { activityId: row.activityId, text: row.text, updatedAt: row.updatedAt };
}

// Upsert the trimmed text. Saving the same text again keeps the old
// `updatedAt`, so an unchanged note never reads as newer than the analysis.
// Throws on empty or over-long text: the route turns empty into a delete and
// over-long into a 400 before it gets here.
export async function saveActivityNote(
  userId: string,
  activityId: string,
  text: string,
): Promise<ActivityNote> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Activity note text is required");
  if (trimmed.length > MAX_ACTIVITY_NOTE_CHARS) {
    throw new Error(`Activity note is longer than ${MAX_ACTIVITY_NOTE_CHARS} characters`);
  }
  const existing = await getActivityNote(userId, activityId);
  if (existing && existing.text === trimmed) return existing;

  const now = Math.floor(Date.now() / 1000);
  const [row] = await getDb()
    .insert(activityNotes)
    .values({ userId, activityId, text: trimmed, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: [activityNotes.userId, activityNotes.activityId],
      set: { text: trimmed, updatedAt: now },
    })
    .returning();
  return { activityId: row.activityId, text: row.text, updatedAt: row.updatedAt };
}

export async function deleteActivityNote(userId: string, activityId: string): Promise<void> {
  await getDb()
    .delete(activityNotes)
    .where(and(eq(activityNotes.userId, userId), eq(activityNotes.activityId, activityId)));
}

// The part of the analysis request that carries the athlete's note, or "" when
// there is none. Kept apart from the Strava description, which is public and
// often just the prescribed session.
export function notePromptSection(note: string | null | undefined): string {
  const text = note?.trim();
  if (!text) return "";
  return `Athlete's private note on this session (written in TriLog, not on Strava):
"""
${text}
"""
This is my own explanation of the day: why I did the session the way I did, how it felt, or what changed. Take it into account in your read. If I say I cut the session short, swapped it or eased off on purpose, judge it on that basis and do not flag it as a failure or a missed target. Do not quote the note back at length; refer to it only where it changes your read.`;
}
