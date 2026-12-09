import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { applyPlanOverrides, createLogger, planSessions } from "@trihards/core";
import { calendarFeeds, getDb, licenses } from "@trihards/db";
import { buildCalendarFeed } from "./ics";
import { getOverrides } from "./plan-overrides";
import { canEncryptTokens, decryptToken, encryptToken } from "./token-crypto";
import { getActiveTrainingPlan } from "./training-plans";
import { getWorkouts } from "./workouts";

const log = createLogger("calendar-feed");

/** The feed's file name is `<token>.ics`; a token is 32 random bytes, base64url. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * The per-athlete part of the feed's event UIDs. Derived from the user id so
 * it never changes (UIDs must stay put for updates to land) without putting
 * the raw id in a document the athlete hands to calendar providers.
 */
export function feedUidScope(userId: string): string {
  return createHash("sha256").update(`calendar-uid:${userId}`).digest("hex").slice(0, 16);
}

/** The path the feed is served at, relative to the app origin. */
export function feedPath(token: string): string {
  return `/api/calendar/feed/${token}.ics`;
}

/** The token out of a `<token>.ics` file name, or null if it is not one. */
export function tokenFromFileName(file: string): string | null {
  const token = file.endsWith(".ics") ? file.slice(0, -4) : file;
  return TOKEN_RE.test(token) ? token : null;
}

export interface FeedState {
  /** Whether a link exists and is serving. */
  active: boolean;
  /**
   * The link's token, when it can be shown again. Null for an active feed
   * whose token was not stored (no TOKEN_ENCRYPTION_KEY when it was made) or
   * cannot be decrypted (the key changed): the link still works, so the
   * athlete is offered Reset and Turn off rather than told the feed is off.
   */
  token: string | null;
}

export async function getFeedState(userId: string): Promise<FeedState> {
  const [row] = await getDb()
    .select({ tokenEnc: calendarFeeds.tokenEnc })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.userId, userId));
  if (!row) return { active: false, token: null };
  if (!row.tokenEnc) return { active: true, token: null };
  try {
    return { active: true, token: decryptToken(row.tokenEnc) };
  } catch (err) {
    log.warn("could not decrypt calendar feed token", { userId, error: String(err) });
    return { active: true, token: null };
  }
}

/**
 * A new secret link for the athlete, replacing any earlier one: the old link
 * stops working at once. Used both to turn the feed on and to reset a link
 * that leaked.
 */
export async function rotateFeedToken(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  // Only an encrypted copy is kept: without a key the link is shown once,
  // never stored readable next to the hash that protects it.
  const tokenEnc = canEncryptTokens() ? encryptToken(token) : null;
  const values = { tokenHash: hashToken(token), tokenEnc, lastFetchedAt: null };
  await getDb()
    .insert(calendarFeeds)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: calendarFeeds.userId,
      set: { ...values, createdAt: Math.floor(Date.now() / 1000) },
    });
  log.info("rotated calendar feed token", { userId });
  return token;
}

/** Turns the feed off: the link stops working. */
export async function deleteFeed(userId: string): Promise<void> {
  await getDb().delete(calendarFeeds).where(eq(calendarFeeds.userId, userId));
  log.info("deleted calendar feed", { userId });
}

/**
 * The athlete a feed token belongs to, or null. A licence is required, as it
 * is for every signed-in read: a revoked athlete's subscription goes quiet.
 */
export async function resolveFeedToken(token: string): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({ userId: calendarFeeds.userId, licenseId: licenses.id })
    .from(calendarFeeds)
    .leftJoin(
      licenses,
      and(eq(licenses.boundUserId, calendarFeeds.userId), isNull(licenses.revokedAt)),
    )
    .where(eq(calendarFeeds.tokenHash, hashToken(token)));
  if (!row?.licenseId) return null;
  void db
    .update(calendarFeeds)
    .set({ lastFetchedAt: Math.floor(Date.now() / 1000) })
    .where(eq(calendarFeeds.userId, row.userId))
    .catch((err) => log.warn("failed to touch last_fetched_at", { error: String(err) }));
  return row.userId;
}

/**
 * The athlete's calendar as an .ics document: exactly what the Calendar tab
 * shows (the active plan with the athlete's moves, skips and edits applied,
 * and their custom workouts), without the Strava activities.
 */
export async function renderFeed(userId: string, calendarUrl: string): Promise<string> {
  const [active, overrides, workouts] = await Promise.all([
    getActiveTrainingPlan(userId),
    getOverrides(userId),
    getWorkouts(userId),
  ]);
  const sessions = applyPlanOverrides(planSessions(active?.plan ?? null), overrides);
  return buildCalendarFeed({ sessions, workouts, calendarUrl, uidScope: feedUidScope(userId) });
}
