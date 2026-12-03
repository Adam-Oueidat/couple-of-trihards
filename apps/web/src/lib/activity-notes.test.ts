import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// getDb() reads this lazily on first call and caches the connection, so setting
// it before any test body runs is enough to keep everything in memory.
process.env.TURSO_DATABASE_URL = ":memory:";

const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../../packages/db/migrations", import.meta.url),
);

let userId: string;
let otherUserId: string;
let notes: typeof import("./activity-notes");

beforeAll(async () => {
  const { getDb, users } = await import("@trihards/db");
  const { sql } = await import("drizzle-orm");
  const db = getDb();

  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const text = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    for (const stmt of text.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)) {
      await db.run(sql.raw(stmt));
    }
  }

  const [a] = await db.insert(users).values({ stravaAthleteId: 8001 }).returning({ id: users.id });
  const [b] = await db.insert(users).values({ stravaAthleteId: 8002 }).returning({ id: users.id });
  userId = a.id;
  otherUserId = b.id;
  notes = await import("./activity-notes");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("activity notes", () => {
  it("returns null when there is no note", async () => {
    expect(await notes.getActivityNote(userId, "100")).toBeNull();
  });

  it("saves a trimmed note, reads it back, and updates it in place", async () => {
    const saved = await notes.saveActivityNote(userId, "101", "  calf was tight, cut it short \n");
    expect(saved.text).toBe("calf was tight, cut it short");
    expect(saved.activityId).toBe("101");
    expect(await notes.getActivityNote(userId, "101")).toEqual(saved);

    vi.useFakeTimers({ now: (saved.updatedAt + 60) * 1000, toFake: ["Date"] });
    const updated = await notes.saveActivityNote(userId, "101", "swapped to the trainer");
    expect(updated.text).toBe("swapped to the trainer");
    expect(updated.updatedAt).toBe(saved.updatedAt + 60);
    expect((await notes.getActivityNote(userId, "101"))?.text).toBe("swapped to the trainer");
  });

  it("keeps updatedAt when the same text is saved again", async () => {
    const first = await notes.saveActivityNote(userId, "102", "easy day");
    vi.useFakeTimers({ now: (first.updatedAt + 600) * 1000, toFake: ["Date"] });
    const again = await notes.saveActivityNote(userId, "102", " easy day ");
    expect(again.updatedAt).toBe(first.updatedAt);
  });

  it("accepts exactly the limit and rejects one character more", async () => {
    const max = "x".repeat(notes.MAX_ACTIVITY_NOTE_CHARS);
    expect((await notes.saveActivityNote(userId, "103", max)).text).toHaveLength(
      notes.MAX_ACTIVITY_NOTE_CHARS,
    );
    await expect(notes.saveActivityNote(userId, "103", `${max}x`)).rejects.toThrow();
    expect((await notes.getActivityNote(userId, "103"))?.text).toBe(max);
  });

  it("rejects empty or whitespace-only text", async () => {
    await expect(notes.saveActivityNote(userId, "104", "   \n ")).rejects.toThrow();
    expect(await notes.getActivityNote(userId, "104")).toBeNull();
  });

  it("deletes a note, and deleting a missing one is fine", async () => {
    await notes.saveActivityNote(userId, "105", "felt flat");
    await notes.deleteActivityNote(userId, "105");
    expect(await notes.getActivityNote(userId, "105")).toBeNull();
    await expect(notes.deleteActivityNote(userId, "105")).resolves.toBeUndefined();
  });

  it("keeps each athlete's note to themselves", async () => {
    await notes.saveActivityNote(userId, "106", "mine");
    expect(await notes.getActivityNote(otherUserId, "106")).toBeNull();

    // Another athlete writing on the same id gets their own row, and deleting
    // theirs leaves this one alone.
    await notes.saveActivityNote(otherUserId, "106", "theirs");
    expect((await notes.getActivityNote(userId, "106"))?.text).toBe("mine");
    await notes.deleteActivityNote(otherUserId, "106");
    expect((await notes.getActivityNote(userId, "106"))?.text).toBe("mine");
  });
});

describe("notePromptSection", () => {
  it("is empty without a note", async () => {
    expect(notes.notePromptSection(null)).toBe("");
    expect(notes.notePromptSection(undefined)).toBe("");
    expect(notes.notePromptSection("  \n")).toBe("");
  });

  it("carries the note and tells the coach how to use it", async () => {
    const section = notes.notePromptSection("  Cut it short, calf was tight  ");
    expect(section).toContain('"""\nCut it short, calf was tight\n"""');
    expect(section).toMatch(/private note/);
    expect(section).toMatch(/do not flag it as a failure/);
    expect(section).toMatch(/Do not quote the note back at length/);
  });
});
