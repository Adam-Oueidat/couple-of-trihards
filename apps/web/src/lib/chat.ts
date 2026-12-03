import Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { chatMessages, conversations, getDb } from "@trihards/db";
import { actionFromToolCall, type CoachAction } from "./chat-events";

export type MessageRole = "user" | "assistant";

export interface StoredMessage {
  id: string;
  role: MessageRole;
  content: string | Anthropic.ContentBlockParam[];
  createdAt: number;
}

export async function getOrCreateConversation(
  userId: string,
  conversationId?: string,
): Promise<string> {
  const db = getDb();
  if (conversationId) {
    const [existing] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.userId, userId),
        ),
      );
    if (existing) return existing.id;
  }
  const [created] = await db
    .insert(conversations)
    .values({ userId })
    .returning({ id: conversations.id });
  return created.id;
}

export interface ConversationMeta {
  id: string;
  startedAt: number;
  lastMessageAt: number;
  // The recap. Read it through recapOf: rows from before the claim columns
  // existed may hold a legacy marker here instead.
  summary: string | null;
  summaryClaimedAt: number | null;
  learnedAt: number | null;
}

function toMeta(row: typeof conversations.$inferSelect): ConversationMeta {
  return {
    id: row.id,
    startedAt: row.startedAt,
    lastMessageAt: row.lastMessageAt,
    summary: row.summary,
    summaryClaimedAt: row.summaryClaimedAt,
    learnedAt: row.learnedAt,
  };
}

export async function getLatestConversation(
  userId: string,
): Promise<ConversationMeta | null> {
  const db = getDb();
  const [latest] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1);
  if (!latest) return null;
  return toMeta(latest);
}

export async function getConversation(
  userId: string,
  conversationId: string,
): Promise<ConversationMeta | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.userId, userId),
      ),
    );
  if (!row) return null;
  return toMeta(row);
}

export async function setConversationSummary(
  userId: string,
  conversationId: string,
  summary: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(conversations)
    .set({ summary })
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.userId, userId),
      ),
    );
}

// While a finished chat is being summarised it carries `summary_claimed_at`,
// so two requests recalling the memory at once cannot both summarise it (and
// both hand the transcript to learnFromAthlete). `learned_at` records that its
// standing notes were read, so a recap that keeps failing is retried without
// reading the chat for notes again.
//
// Before those columns existed the same state was written into `summary` as a
// marker string. Old rows may still hold one; such a summary is never a recap,
// and the next claim clears it.
//   @@trilog-memory:claim:<unix>:<0|1>  claimed; 1 = notes already learned
//   @@trilog-memory:learned             notes learned, recap still to write
const LEGACY_MARKER_PREFIX = "@@trilog-memory:";

function legacyMarker(summary: string | null): { claimedAt: number | null; learned: boolean } | null {
  if (!summary?.startsWith(LEGACY_MARKER_PREFIX)) return null;
  const claim = /^claim:(\d+):([01])$/.exec(summary.slice(LEGACY_MARKER_PREFIX.length));
  if (claim) return { claimedAt: Number(claim[1]), learned: claim[2] === "1" };
  // "learned", or a marker this code does not know: treat as learned, so it is
  // never quoted as a recap and never re-learned.
  return { claimedAt: null, learned: true };
}

export type SummaryState =
  | { kind: "none" }
  | { kind: "recap"; text: string }
  | { kind: "claimed"; at: number; learned: boolean }
  | { kind: "learned" };

export function summaryState(
  c: Pick<ConversationMeta, "summary" | "summaryClaimedAt" | "learnedAt">,
): SummaryState {
  const recap = recapOf(c.summary);
  if (recap !== null) return { kind: "recap", text: recap };
  const legacy = legacyMarker(c.summary);
  const learned = c.learnedAt !== null || (legacy?.learned ?? false);
  const claimedAt = c.summaryClaimedAt ?? legacy?.claimedAt ?? null;
  if (claimedAt !== null) return { kind: "claimed", at: claimedAt, learned };
  return learned ? { kind: "learned" } : { kind: "none" };
}

/** The stored recap, or null while there is none (including a legacy marker). */
export function recapOf(summary: string | null): string | null {
  if (!summary || summary.startsWith(LEGACY_MARKER_PREFIX)) return null;
  return summary;
}

/**
 * Claims the chat for summarising at `at`, only if its row still holds exactly
 * what `seen` was read with, so a claim (or a takeover of a stale one) is taken
 * by exactly one caller. Clears a legacy marker, carrying its "learned" over.
 * True when this call took it.
 */
export async function claimSummary(
  userId: string,
  seen: ConversationMeta,
  at: number,
): Promise<boolean> {
  const legacy = legacyMarker(seen.summary);
  const rows = await getDb()
    .update(conversations)
    .set({
      summaryClaimedAt: at,
      ...(legacy ? { summary: null } : {}),
      ...(legacy?.learned && seen.learnedAt === null ? { learnedAt: at } : {}),
    })
    .where(
      and(
        eq(conversations.id, seen.id),
        eq(conversations.userId, userId),
        // IS, not =, so a null matches a null column.
        sql`${conversations.summary} IS ${seen.summary}`,
        sql`${conversations.summaryClaimedAt} IS ${seen.summaryClaimedAt}`,
      ),
    )
    .returning({ id: conversations.id });
  return rows.length > 0;
}

/**
 * Releases the claim taken at `claimedAt`, storing the recap when there is one
 * and recording that the notes were learned. Only the holder of that claim can
 * release it: a claim taken over after going stale makes this a no-op. True
 * when this call wrote it.
 */
export async function releaseSummaryClaim(
  userId: string,
  conversationId: string,
  claimedAt: number,
  result: { recap: string | null; learned: boolean },
): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const rows = await getDb()
    .update(conversations)
    .set({
      summaryClaimedAt: null,
      ...(result.recap ? { summary: result.recap } : {}),
      ...(result.learned ? { learnedAt: sql`COALESCE(${conversations.learnedAt}, ${now})` } : {}),
    })
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.userId, userId),
        eq(conversations.summaryClaimedAt, claimedAt),
      ),
    )
    .returning({ id: conversations.id });
  return rows.length > 0;
}

// Conversations with a turn at or after `sinceTs`, newest first — the window
// the coach's shared memory is built from (see coach-memory.ts).
export async function getRecentConversations(
  userId: string,
  sinceTs: number,
  limit: number,
): Promise<ConversationMeta[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.userId, userId),
        gte(conversations.lastMessageAt, sinceTs),
      ),
    )
    .orderBy(desc(conversations.lastMessageAt))
    .limit(limit);
  return rows.map(toMeta);
}

// Unix-seconds timestamp of the user's most recent chat turn across all
// conversations (max lastMessageAt), or null. Used as the "since we last spoke"
// cutoff for surfacing newly-logged activities — read it *before* persisting the
// current turn.
export async function lastInteractionTs(
  userId: string,
): Promise<number | null> {
  const db = getDb();
  const [latest] = await db
    .select({ lastMessageAt: conversations.lastMessageAt })
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1);
  return latest?.lastMessageAt ?? null;
}

function parseContent(raw: string): string | Anthropic.ContentBlockParam[] {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export async function saveMessage(
  userId: string,
  conversationId: string,
  role: MessageRole,
  // The coach streams through the beta namespace, whose blocks are a superset.
  content:
    | string
    | Anthropic.ContentBlockParam[]
    | Anthropic.Beta.BetaContentBlockParam[],
): Promise<void> {
  const db = getDb();
  await db.insert(chatMessages).values({
    userId,
    conversationId,
    role,
    content: JSON.stringify(content),
  });
  // Scoped by userId like every other conversation query in this file. The id
  // always arrives from an already-scoped lookup today, so this is not
  // currently reachable — it closes the one gap in the invariant rather than a
  // live hole.
  await db
    .update(conversations)
    .set({ lastMessageAt: Math.floor(Date.now() / 1000) })
    .where(
      and(eq(conversations.id, conversationId), eq(conversations.userId, userId)),
    );
}

// The newest `limit` messages of a conversation, returned oldest → newest.
// Counted from the end of the thread: past the limit, it is the opening turns
// that drop out, never the latest ones.
export async function getLatestConversationMessages(
  userId: string,
  conversationId: string,
  limit: number,
): Promise<StoredMessage[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.userId, userId),
        eq(chatMessages.conversationId, conversationId),
      ),
    )
    // created_at is in whole seconds, so a tool_use and its tool_result often
    // share one; rowid breaks the tie in insertion order, so the replay never
    // puts a tool_result before the tool_use it answers.
    .orderBy(desc(chatMessages.createdAt), desc(sql`rowid`))
    .limit(limit);
  return rows.reverse().map((r) => ({
    id: r.id,
    role: r.role as MessageRole,
    content: parseContent(r.content),
    createdAt: r.createdAt,
  }));
}

// A stored row the API will accept as the first turn of a replay: a user turn
// that is the athlete talking, not a tool_result answering a tool_use that has
// fallen out of the window.
function isPlainUserTurn(m: StoredMessage): boolean {
  if (m.role !== "user") return false;
  if (typeof m.content === "string") return true;
  return !m.content.some((b) => b.type === "tool_result");
}

function hasToolUse(m: StoredMessage): boolean {
  return (
    m.role === "assistant" &&
    typeof m.content !== "string" &&
    m.content.some((b) => b.type === "tool_use")
  );
}

// Snap a newest-N slice of a thread to boundaries the API accepts. The front is
// trimmed to the first plain user turn, so the window never opens on an orphaned
// tool_result or on an assistant turn. The back drops an assistant tool_use
// whose tool_result was never stored (a round cut off mid-stream), since a
// dangling tool_use is the same 400 from the other side.
export function trimToReplayWindow(messages: StoredMessage[]): StoredMessage[] {
  const start = messages.findIndex(isPlainUserTurn);
  if (start === -1) return [];
  let end = messages.length;
  while (end > start && hasToolUse(messages[end - 1])) end--;
  return messages.slice(start, end);
}

// The last `limit` rows of a thread that can be replayed to the model as-is.
export async function getReplayHistory(
  userId: string,
  conversationId: string,
  limit: number,
): Promise<StoredMessage[]> {
  return trimToReplayWindow(
    await getLatestConversationMessages(userId, conversationId, limit),
  );
}

// For UI rendering: collapse complex content into a text string. Returns
// null for messages that are purely tool plumbing (no visible text).
export function messageToText(m: StoredMessage): string | null {
  if (typeof m.content === "string") return m.content;
  const texts: string[] = [];
  for (const block of m.content) {
    if (block.type === "text") texts.push(block.text);
  }
  return texts.length > 0 ? texts.join("\n") : null;
}

// ---------- Reading conversations back for the chat panel ----------

export interface ConversationListItem {
  id: string;
  startedAt: number;
  lastMessageAt: number;
  /** The athlete's opening message, shortened; null if they never wrote one. */
  title: string | null;
}

const TITLE_CHARS = 80;

/**
 * The athlete's conversations, newest first, each titled by its opening
 * message. Conversations with no message at all (opened and abandoned) are
 * left out: there is nothing to show for them.
 */
export async function listConversations(
  userId: string,
  limit: number,
): Promise<ConversationListItem[]> {
  const db = getDb();
  // A correlated subquery reads each conversation's opening message without a
  // query per conversation. The outer table is named literally: drizzle
  // renders ${conversations.id} unqualified here, which would bind to m.id.
  const firstMessage = sql<string | null>`(
    select m.content from chat_messages m
    where m.conversation_id = "conversations"."id"
      and m.user_id = ${userId}
      and m.role = 'user'
    order by m.created_at asc, m.rowid asc
    limit 1
  )`;
  const rows = await db
    .select({
      id: conversations.id,
      startedAt: conversations.startedAt,
      lastMessageAt: conversations.lastMessageAt,
      first: firstMessage,
    })
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(limit);
  return rows
    .filter((r) => r.first !== null)
    .map((r) => {
      const content = parseContent(r.first as string);
      const text = typeof content === "string" ? content.replace(/\s+/g, " ").trim() : "";
      return {
        id: r.id,
        startedAt: r.startedAt,
        lastMessageAt: r.lastMessageAt,
        title: text
          ? text.length > TITLE_CHARS
            ? `${text.slice(0, TITLE_CHARS - 1).trimEnd()}…`
            : text
          : null,
      };
    });
}

export interface HistoryRow {
  role: MessageRole;
  content: string;
  /** What the coach changed while writing this reply (workouts added, sessions moved). */
  actions?: CoachAction[];
}

/**
 * Stored rows as the panel shows them: the text of each turn, with tool
 * plumbing folded away. A tool call that changed something is kept as an
 * action on the reply that followed it, so a reloaded thread still shows
 * "Added to calendar" where the athlete first saw it.
 */
export function toHistoryRows(stored: StoredMessage[]): HistoryRow[] {
  const rows: HistoryRow[] = [];
  const toolUses = new Map<string, { id: string; name: string; input: unknown }>();
  let pending: CoachAction[] = [];
  for (const m of stored) {
    if (typeof m.content !== "string") {
      for (const block of m.content) {
        if (block.type === "tool_use") {
          toolUses.set(block.id, { id: block.id, name: block.name, input: block.input });
        } else if (block.type === "tool_result") {
          const use = toolUses.get(block.tool_use_id);
          const result = typeof block.content === "string" ? block.content : "";
          const action = use ? actionFromToolCall(use, result) : null;
          if (action) pending.push(action);
        }
      }
    }
    const text = messageToText(m);
    if (!text) continue;
    if (m.role === "assistant" && pending.length > 0) {
      rows.push({ role: m.role, content: text, actions: pending });
      pending = [];
    } else {
      rows.push({ role: m.role, content: text });
    }
  }
  // Actions whose closing reply never arrived (a turn cut off after its tools
  // ran) still happened: attach them to the last reply rather than lose them.
  if (pending.length > 0) {
    const last = rows.findLast((r) => r.role === "assistant");
    if (last) last.actions = [...(last.actions ?? []), ...pending];
  }
  return rows;
}
