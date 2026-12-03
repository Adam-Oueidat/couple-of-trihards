import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { anonLimiter, createLogger, TRAINING_HISTORY_WEEKS } from "@trihards/core";
import { getDb, licenses, users } from "@trihards/db";
import { exchangeCodeForTokens, refreshAfterResponse } from "@/lib/strava";
import { getSession } from "@/lib/session";
import { resolveSession } from "@/lib/auth";
import { createMobileAuthCode } from "@/lib/mobile-auth-codes";
import { saveStravaTokens } from "@/lib/strava-tokens";
import { decodeState, OAUTH_STATE_COOKIE } from "@/lib/oauth-state";
import { appOrigin, clientIp, withLimit } from "@/lib/api";

const log = createLogger("auth:callback");

type OAuthState =
  | { kind: "mobile"; redirect: string; codeChallenge: string }
  | { kind: "web"; nonce: string };

// Expire the CSRF state cookie once it has served its purpose.
function clearStateCookie(res: NextResponse): NextResponse {
  res.cookies.set(OAUTH_STATE_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}

export async function GET(request: NextRequest) {
  // Every call that gets past the state check posts to Strava's token endpoint
  // with the app's credentials, and a signed state stays valid for ten
  // minutes, so the redeeming side is metered as well as the minting side.
  const limited = await withLimit(anonLimiter(), `callback:${clientIp(request)}`);
  if (limited) return limited;

  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  // States are minted at /start and must be redeemed promptly; a stale one is
  // rejected to bound replay of a captured callback URL.
  const state = decodeState<OAuthState>(searchParams.get("state"), 10 * 60 * 1000);

  // CSRF defense for the web flow: the signed state must carry the same nonce
  // we stored in the browser's httpOnly cookie at /start. Reject otherwise so a
  // forged callback can't complete a login in the victim's browser.
  if (state?.kind !== "mobile") {
    const cookieNonce = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
    if (state?.kind !== "web" || !cookieNonce || cookieNonce !== state.nonce) {
      log.warn("web oauth state mismatch");
      return clearStateCookie(
        NextResponse.redirect(new URL("/?error=access_denied", appOrigin(request))),
      );
    }
  }

  // A mobile state minted before PKCE was required carries no challenge.
  if (state?.kind === "mobile" && !state.codeChallenge) {
    log.warn("mobile oauth state without code_challenge");
    const url = new URL(state.redirect);
    url.searchParams.set("error", "access_denied");
    return NextResponse.redirect(url.toString());
  }

  if (error || !code) {
    log.warn("oauth denied or missing code", { error, kind: state?.kind ?? "web" });
    if (state?.kind === "mobile") {
      const url = new URL(state.redirect);
      url.searchParams.set("error", "access_denied");
      return NextResponse.redirect(url.toString());
    }
    return clearStateCookie(
      NextResponse.redirect(new URL("/?error=access_denied", appOrigin(request))),
    );
  }

  try {
    const tokens = await exchangeCodeForTokens(code);

    if (state?.kind === "mobile") {
      // Mobile flow: create-or-find user, issue a one-time code, deep-link back.
      const db = getDb();
      const [existing] = await db
        .select()
        .from(users)
        .where(eq(users.stravaAthleteId, tokens.athlete_id));
      let userId: string;
      if (existing) {
        userId = existing.id;
      } else {
        const displayName =
          [tokens.athlete_firstname, tokens.athlete_lastname]
            .filter(Boolean)
            .join(" ") || null;
        const [created] = await db
          .insert(users)
          .values({ stravaAthleteId: tokens.athlete_id, displayName })
          .returning({ id: users.id });
        userId = created.id;
      }

      // Mobile clients never carry a cookie, so the database row is the only
      // place their Strava credentials can live.
      await saveStravaTokens(userId, {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: tokens.expires_at,
      });

      // Never the bearer token itself: a one-time code the app redeems with
      // its PKCE verifier at POST /api/auth/mobile/token.
      const authCode = await createMobileAuthCode(userId, state.codeChallenge);

      const [activeLicense] = await db
        .select({ id: licenses.id })
        .from(licenses)
        .where(eq(licenses.boundUserId, userId));

      log.info("mobile sign-in", {
        userId,
        athleteId: tokens.athlete_id,
        needsLicense: !activeLicense,
      });

      const url = new URL(state.redirect);
      url.searchParams.set("code", authCode);
      url.searchParams.set("needs_license", activeLicense ? "false" : "true");
      return NextResponse.redirect(url.toString());
    }

    // Web flow: set the iron-session cookie.
    const session = await getSession();
    session.tokens = tokens;

    await session.save();

    const resolved = await resolveSession();
    if (resolved) {
      await saveStravaTokens(resolved.userId, {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: tokens.expires_at,
      });

      // A fresh login should show live data — but it should not make the
      // athlete WAIT for it. This used to drop every cached row here, which
      // guaranteed the next dashboard render had nothing to serve and had to
      // walk all of Strava before it could paint: seconds of skeleton after
      // every single sign-in.
      //
      // Refreshing after the response gets the same freshness with none of the
      // wait. The cached rows stay readable throughout, so the dashboard
      // renders instantly from them and picks up the new data on the next
      // render. Deduplicated against the dashboard's own daily sync.
      //
      // Only for licensed athletes: an unlicensed one lands on /activate and
      // cannot see the dashboard, so a 52-week walk on their behalf would only
      // spend Strava budget. Their first dashboard render after activating
      // fetches on demand.
      if (resolved.license) {
        refreshAfterResponse(resolved, TRAINING_HISTORY_WEEKS);
      }
    }
    const destination = resolved?.license ? "/dashboard" : "/activate";
    log.info("web sign-in", {
      athleteId: tokens.athlete_id,
      userId: resolved?.userId,
      destination,
    });
    return clearStateCookie(
      NextResponse.redirect(new URL(destination, appOrigin(request))),
    );
  } catch (err) {
    log.error("oauth callback failed", err);
    if (state?.kind === "mobile") {
      const url = new URL(state.redirect);
      url.searchParams.set("error", "auth_failed");
      return NextResponse.redirect(url.toString());
    }
    return clearStateCookie(
      NextResponse.redirect(new URL("/?error=auth_failed", appOrigin(request))),
    );
  }
}
