import { and, eq } from "drizzle-orm";
import { createLogger } from "@trihards/core";
import { getDb, stravaTokens } from "@trihards/db";
import { refreshStravaTokens, tokensNeedRefresh } from "./strava-auth";
import { getSession } from "./session";
import { decryptToken, encryptToken } from "./token-crypto";

const log = createLogger("strava-tokens");

export interface AccessTokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

/**
 * Strava credentials, keyed by our own user id.
 *
 * These used to live only in the iron-session cookie, which meant every Strava
 * call implicitly required a browser session: a mobile client authenticating
 * with a bearer token had no cookie, so `getValidAccessToken` threw, and a
 * client with a *stale* cookie authenticated as one user while fetching another
 * user's Strava data. Keying the tokens by `userId` makes the caller's proven
 * identity — bearer or cookie — the only thing that selects credentials.
 */
export async function loadStravaTokens(
  userId: string,
): Promise<AccessTokenSet | null> {
  const row = await loadRow(userId);
  return row ? row.tokens : null;
}

interface StoredTokens {
  tokens: AccessTokenSet;
  // The refresh token exactly as stored (ciphertext when encrypted). Every
  // write produces a different value — Strava rotates the token, and the
  // encryption uses a fresh IV — so it is the compare-and-set version of the
  // row. `updated_at` is only second-grained, too coarse to tell two
  // refreshes apart.
  storedRefreshToken: string;
}

async function loadRow(userId: string): Promise<StoredTokens | null> {
  const db = getDb();
  const [row] = await db
    .select({
      accessToken: stravaTokens.accessToken,
      refreshToken: stravaTokens.refreshToken,
      expiresAt: stravaTokens.expiresAt,
    })
    .from(stravaTokens)
    .where(eq(stravaTokens.userId, userId));
  if (!row) return null;
  // Legacy plaintext rows pass through; encrypted ones need TOKEN_ENCRYPTION_KEY.
  return {
    tokens: {
      accessToken: decryptToken(row.accessToken),
      refreshToken: decryptToken(row.refreshToken),
      expiresAt: row.expiresAt,
    },
    storedRefreshToken: row.refreshToken,
  };
}

export async function saveStravaTokens(
  userId: string,
  tokens: AccessTokenSet,
): Promise<void> {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  // Encrypted at rest when TOKEN_ENCRYPTION_KEY is set (see token-crypto.ts);
  // this is also what upgrades a legacy plaintext row on its next refresh.
  const accessToken = encryptToken(tokens.accessToken);
  const refreshToken = encryptToken(tokens.refreshToken);
  await db
    .insert(stravaTokens)
    .values({
      userId,
      accessToken,
      refreshToken,
      expiresAt: tokens.expiresAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: stravaTokens.userId,
      set: {
        accessToken,
        refreshToken,
        expiresAt: tokens.expiresAt,
        updatedAt: now,
      },
    });
}

/**
 * Seeds the token row for a session that predates this table.
 *
 * Everyone already logged in when this shipped has credentials in their cookie
 * and no database row. Rather than force them to re-authenticate, the first
 * Strava call on their behalf copies the cookie's tokens into the row. After
 * that the cookie is never consulted for credentials again — it stays only as
 * the web login gate and profile source.
 *
 * Returns null for a bearer-only caller with no cookie, which is exactly the
 * case that used to throw "Not authenticated".
 */
async function bootstrapFromCookie(userId: string): Promise<AccessTokenSet | null> {
  const session = await getSession();
  if (!session.tokens) return null;

  const tokens: AccessTokenSet = {
    accessToken: session.tokens.access_token,
    refreshToken: session.tokens.refresh_token,
    expiresAt: session.tokens.expires_at,
  };
  await saveStravaTokens(userId, tokens);
  log.info("migrated cookie tokens into strava_tokens", { userId });
  return tokens;
}

/**
 * A usable Strava access token for one user, refreshing and persisting when it
 * is close to expiry.
 *
 * Refresh happens here rather than in the proxy because the database, unlike a
 * cookie, can be written from a Server Component. That also makes this the only
 * writer of a user's refresh token, so a rotated token can't be persisted to
 * one store and lost from the other.
 */
export async function getValidAccessToken(userId: string): Promise<string> {
  const stored = await loadRow(userId);
  if (!stored) {
    const seeded = await bootstrapFromCookie(userId);
    if (!seeded) throw new Error("Not authenticated");
    if (!tokensNeedRefresh(seeded.expiresAt)) return seeded.accessToken;
    // Re-read so the refresh below has the stored value to compare against.
    return getValidAccessToken(userId);
  }

  if (!tokensNeedRefresh(stored.tokens.expiresAt)) return stored.tokens.accessToken;

  // Single-flight per user within this process. Strava rotates the refresh
  // token on use, so N parallel callers (a paginated walk, the dashboard's
  // concurrent fetches) each refreshing the same expired token would race: all
  // but one present a refresh token that is already spent. Across instances
  // the same race is settled in the database (see refreshAndSave).
  const existing = inFlightTokenRefresh.get(userId);
  if (existing) return existing;
  const work = refreshAndSave(userId, stored).finally(() => {
    inFlightTokenRefresh.delete(userId);
  });
  inFlightTokenRefresh.set(userId, work);
  return work;
}

const inFlightTokenRefresh = new Map<string, Promise<string>>();
const REREAD_DELAY_MS = 750;

/**
 * Refreshes and saves with a compare-and-set on the stored refresh token, so
 * when two server instances refresh the same user at once only one result is
 * kept: the loser re-reads the row and uses the winner's access token.
 *
 * Strava may also reject our refresh token outright because another instance
 * already spent it. Before failing, re-read: if the row has moved on, that
 * instance's tokens are the answer.
 */
async function refreshAndSave(userId: string, read: StoredTokens): Promise<string> {
  const current = read.tokens;
  log.info("refreshing Strava token", { userId, expiresAt: current.expiresAt });

  let refreshed: Awaited<ReturnType<typeof refreshStravaTokens>>;
  try {
    refreshed = await refreshStravaTokens(current.refreshToken);
  } catch (err) {
    // The other instance may still be between Strava's answer and its save, so
    // look twice before giving up.
    const winner =
      (await movedOn(userId, read)) ??
      (await new Promise((r) => setTimeout(r, REREAD_DELAY_MS)).then(() => movedOn(userId, read)));
    if (winner) {
      log.info("refresh lost to another instance; using its token", { userId });
      return winner.accessToken;
    }
    throw err;
  }

  const next: AccessTokenSet = {
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token,
    expiresAt: refreshed.expires_at,
  };
  if (await compareAndSaveTokens(userId, read.storedRefreshToken, next)) {
    return next.accessToken;
  }

  // Another instance saved first. Strava keeps the previous access token valid
  // until it expires, but its row is the one every later read will use.
  const winner = await loadRow(userId);
  if (winner && !tokensNeedRefresh(winner.tokens.expiresAt)) {
    log.info("token refresh CAS lost; using the stored winner", { userId });
    return winner.tokens.accessToken;
  }
  // The row vanished or holds nothing usable: ours is still a valid token.
  log.warn("token refresh CAS lost with no usable winner", { userId });
  return next.accessToken;
}

// The row's tokens when another writer has replaced the ones we read and they
// are still usable, else null.
async function movedOn(userId: string, read: StoredTokens): Promise<AccessTokenSet | null> {
  const latest = await loadRow(userId).catch(() => null);
  if (!latest || latest.storedRefreshToken === read.storedRefreshToken) return null;
  return tokensNeedRefresh(latest.tokens.expiresAt) ? null : latest.tokens;
}

/** Writes `next` only if the stored refresh token is still `expectedStored`. True when it did. */
async function compareAndSaveTokens(
  userId: string,
  expectedStored: string,
  next: AccessTokenSet,
): Promise<boolean> {
  const rows = await getDb()
    .update(stravaTokens)
    .set({
      accessToken: encryptToken(next.accessToken),
      refreshToken: encryptToken(next.refreshToken),
      expiresAt: next.expiresAt,
      updatedAt: Math.floor(Date.now() / 1000),
    })
    .where(and(eq(stravaTokens.userId, userId), eq(stravaTokens.refreshToken, expectedStored)))
    .returning({ userId: stravaTokens.userId });
  return rows.length > 0;
}
