import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.TURSO_DATABASE_URL = ":memory:";

// One fake model behind both the recap and the notes learner, told apart by
// their system prompts. Each answer takes a moment, so two recalls really do
// overlap.
const calls = { learn: 0, summary: 0 };
let summaryStop = "end_turn";
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {}
  class Anthropic {
    static APIError = APIError;
    messages = {
      create: async (req: { system: string }) => {
        await new Promise((r) => setTimeout(r, 20));
        if (req.system.includes("long-term notes")) {
          calls.learn++;
          return {
            stop_reason: "end_turn",
            content: [{ type: "text", text: JSON.stringify({ add: [], update: [], retire: [] }) }],
          };
        }
        calls.summary++;
        return { stop_reason: summaryStop, content: [{ type: "text", text: "Rested Friday 2026-10-09." }] };
      },
    };
  }
  return { default: Anthropic };
});

const MIGRATIONS_DIR = fileURLToPath(new URL("../../../../packages/db/migrations", import.meta.url));

let schema: typeof import("@trihards/db");
let chat: typeof import("./chat");
let memory: typeof import("./coach-memory");
let nextAthlete = 9900;

beforeAll(async () => {
  schema = await import("@trihards/db");
  const { sql } = await import("drizzle-orm");
  const db = schema.getDb();
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const text = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    for (const stmt of text.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)) {
      await db.run(sql.raw(stmt));
    }
  }
  chat = await import("./chat");
  memory = await import("./coach-memory");
});

beforeEach(() => {
  calls.learn = 0;
  calls.summary = 0;
  summaryStop = "end_turn";
});

async function finishedChat() {
  const [u] = await schema
    .getDb()
    .insert(schema.users)
    .values({ stravaAthleteId: nextAthlete++ })
    .returning({ id: schema.users.id });
  const conversationId = await chat.getOrCreateConversation(u.id);
  await chat.saveMessage(u.id, conversationId, "user", "I rested on Friday");
  await chat.saveMessage(u.id, conversationId, "assistant", "Good, that counts.");
  const meta = (await chat.getConversation(u.id, conversationId))!;
  return { userId: u.id, meta };
}

describe("summarising a finished chat", () => {
  it("learns from and summarises it once when two recalls land together", async () => {
    const { userId, meta } = await finishedChat();

    const [a, b] = await Promise.all([
      memory.summarizeAndStore(userId, meta, "2026-10-09"),
      memory.summarizeAndStore(userId, meta, "2026-10-09"),
    ]);

    expect(calls.learn).toBe(1);
    expect(calls.summary).toBe(1);
    expect([a, b].filter(Boolean)).toEqual(["Rested Friday 2026-10-09."]);
    const stored = (await chat.getConversation(userId, meta.id))!;
    expect(stored.summary).toBe("Rested Friday 2026-10-09.");
    expect(stored.summaryClaimedAt).toBeNull();
    expect(stored.learnedAt).not.toBeNull();
  });

  it("keeps no cut-off recap, and does not read the chat for notes again on the retry", async () => {
    const { userId, meta } = await finishedChat();
    summaryStop = "max_tokens";

    expect(await memory.summarizeAndStore(userId, meta, "2026-10-09")).toBeNull();
    const afterFirst = (await chat.getConversation(userId, meta.id))!;
    expect(chat.recapOf(afterFirst.summary)).toBeNull();
    expect(afterFirst.summary).toBeNull();
    expect(afterFirst.summaryClaimedAt).toBeNull();
    expect(chat.summaryState(afterFirst).kind).toBe("learned");

    summaryStop = "end_turn";
    expect(await memory.summarizeAndStore(userId, afterFirst, "2026-10-09")).toBe("Rested Friday 2026-10-09.");
    expect(calls.learn).toBe(1);
    expect(calls.summary).toBe(2);
  });

  it("quotes a chat another request is still summarising instead of dropping it", async () => {
    const { userId, meta } = await finishedChat();
    expect(await chat.claimSummary(userId, meta, Math.floor(Date.now() / 1000))).toBe(true);
    // A second claim against the same read loses.
    expect(await chat.claimSummary(userId, meta, Math.floor(Date.now() / 1000))).toBe(false);

    const text = await memory.getCoachingMemory(userId, [], "2099-01-01");
    expect(calls.summary).toBe(0);
    expect(text).toContain("quoted as it ended");
    expect(text).toContain("Athlete: I rested on Friday");
  });
});

describe("rows written with the legacy summary markers", () => {
  async function withLegacySummary(summary: string) {
    const { userId, meta } = await finishedChat();
    await schema
      .getDb()
      .update(schema.conversations)
      .set({ summary })
      .where(eq(schema.conversations.id, meta.id));
    return { userId, meta: (await chat.getConversation(userId, meta.id))! };
  }

  it("reads a marker as no recap", () => {
    expect(chat.recapOf("@@trilog-memory:learned")).toBeNull();
    expect(chat.recapOf("@@trilog-memory:claim:1:0")).toBeNull();
    expect(chat.recapOf("Rested.")).toBe("Rested.");
  });

  it("keeps a legacy 'learned' marker's learning and replaces it with the recap", async () => {
    const { userId, meta } = await withLegacySummary("@@trilog-memory:learned");
    expect(chat.summaryState(meta).kind).toBe("learned");

    expect(await memory.summarizeAndStore(userId, meta, "2026-10-09")).toBe("Rested Friday 2026-10-09.");
    expect(calls.learn).toBe(0);
    const stored = (await chat.getConversation(userId, meta.id))!;
    expect(stored.summary).toBe("Rested Friday 2026-10-09.");
    expect(stored.learnedAt).not.toBeNull();
  });

  it("respects a fresh legacy claim and takes over a stale one, clearing the marker", async () => {
    const now = Math.floor(Date.now() / 1000);
    const fresh = await withLegacySummary(`@@trilog-memory:claim:${now}:0`);
    expect(await memory.summarizeAndStore(fresh.userId, fresh.meta, "2026-10-09")).toBeNull();
    expect(calls.summary).toBe(0);

    const stale = await withLegacySummary(`@@trilog-memory:claim:${now - 3600}:1`);
    expect(chat.summaryState(stale.meta)).toEqual({ kind: "claimed", at: now - 3600, learned: true });
    // A failed recap still clears the marker, and keeps "learned".
    summaryStop = "max_tokens";
    expect(await memory.summarizeAndStore(stale.userId, stale.meta, "2026-10-09")).toBeNull();
    expect(calls.learn).toBe(0);
    const stored = (await chat.getConversation(stale.userId, stale.meta.id))!;
    expect(stored.summary).toBeNull();
    expect(stored.summaryClaimedAt).toBeNull();
    expect(chat.summaryState(stored).kind).toBe("learned");
  });
});

describe("replaying a chat", () => {
  it("keeps rows written in the same second in the order they were written", async () => {
    const { userId, meta } = await finishedChat();
    const db = schema.getDb();
    const at = 1_800_000_000;
    for (const [i, role] of (["user", "assistant", "user", "assistant"] as const).entries()) {
      await db.insert(schema.chatMessages).values({
        // Ids that sort against insertion order, so only rowid can get it right.
        id: `z-${9 - i}`,
        userId,
        conversationId: meta.id,
        role,
        content: JSON.stringify(`turn ${i}`),
        createdAt: at,
      });
    }
    const rows = await chat.getLatestConversationMessages(userId, meta.id, 4);
    expect(rows.map((r) => r.content)).toEqual(["turn 0", "turn 1", "turn 2", "turn 3"]);
  });
});
