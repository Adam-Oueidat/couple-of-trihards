import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { createLogger } from "@trihards/core";
import { getDb, mobileAuthCodes } from "@trihards/db";

const log = createLogger("mobile-auth-codes");

// The mobile OAuth hand-off, PKCE style (RFC 7636, S256 only).
//
// The app opens /api/auth/strava/start with a code_challenge; it is carried in
// the signed OAuth state to the callback, which stores a one-time code bound to
// it and deep-links back with `?code=` rather than a bearer token. The app then
// POSTs the code with its code_verifier to /api/auth/mobile/token. Any other
// app that registers the same URL scheme can see the code, but without the
// verifier it cannot redeem it.

// How long a code may wait to be exchanged. The app redeems it the moment the
// deep link opens, so this only needs to cover a slow network.
export const MOBILE_AUTH_CODE_TTL_SECONDS = 3 * 60;

// base64url(sha256(verifier)) is always 43 characters.
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
// RFC 7636 §4.1: 43-128 unreserved characters.
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;

export function s256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function isValidCodeVerifier(verifier: unknown): verifier is string {
  return typeof verifier === "string" && VERIFIER_RE.test(verifier);
}

/**
 * The code_challenge a mobile /start request must carry, or why it is refused.
 * Only S256 is accepted, and the method must be named: `plain` would put the
 * secret itself in the browser URL.
 */
export function parseCodeChallenge(
  challenge: string | null,
  method: string | null,
): { ok: true; challenge: string } | { ok: false; error: string } {
  if (!challenge) return { ok: false, error: "code_challenge is required" };
  if (method !== "S256") return { ok: false, error: "code_challenge_method must be S256" };
  if (!CHALLENGE_RE.test(challenge)) return { ok: false, error: "invalid code_challenge" };
  return { ok: true, challenge };
}

function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** Stores a fresh single-use code for this user and challenge; returns the plaintext code. */
export async function createMobileAuthCode(userId: string, challenge: string): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const db = getDb();
  await db.insert(mobileAuthCodes).values({
    codeHash: hashCode(code),
    userId,
    codeChallenge: challenge,
    expiresAt: now + MOBILE_AUTH_CODE_TTL_SECONDS,
  });
  // Housekeeping: codes are worthless a few minutes after issue.
  void db
    .delete(mobileAuthCodes)
    .where(lt(mobileAuthCodes.expiresAt, now - 24 * 3600))
    .catch((err) => log.warn("failed to sweep old auth codes", { error: String(err) }));
  return code;
}

/**
 * Redeems a code with its PKCE verifier: the user id it was issued to, or null.
 *
 * The code is consumed by a conditional update (unconsumed and unexpired) before
 * the verifier is checked, so it can be used at most once — even by two
 * concurrent requests — and a wrong verifier burns it rather than allowing
 * further guesses.
 */
export async function redeemMobileAuthCode(
  code: string,
  verifier: string,
): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000);
  const codeHash = hashCode(code);
  const [row] = await getDb()
    .update(mobileAuthCodes)
    .set({ consumedAt: now })
    .where(
      and(
        eq(mobileAuthCodes.codeHash, codeHash),
        isNull(mobileAuthCodes.consumedAt),
        gt(mobileAuthCodes.expiresAt, now),
      ),
    )
    .returning({ userId: mobileAuthCodes.userId, challenge: mobileAuthCodes.codeChallenge });
  if (!row) {
    log.warn("auth code unknown, used or expired", { hashPrefix: codeHash.slice(0, 8) });
    return null;
  }
  const expected = Buffer.from(row.challenge);
  const actual = Buffer.from(s256(verifier));
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    log.warn("auth code verifier mismatch", { userId: row.userId });
    return null;
  }
  return row.userId;
}
