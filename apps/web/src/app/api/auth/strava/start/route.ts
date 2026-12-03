import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { anonLimiter, createLogger } from "@trihards/core";
import { clientIp, withLimit } from "@/lib/api";
import { isAllowedRedirect } from "@/lib/deep-link";
import { parseCodeChallenge } from "@/lib/mobile-auth-codes";
import { encodeState, OAUTH_STATE_COOKIE } from "@/lib/oauth-state";
import { getStravaAuthUrl } from "@/lib/strava";

const log = createLogger("auth:start");

export async function GET(request: NextRequest) {
  const limited = await withLimit(anonLimiter(), clientIp(request));
  if (limited) return limited;

  const url = new URL(request.url);
  const redirect = url.searchParams.get("redirect");

  // Web flow: no deep-link redirect. Mint a random nonce, stash it in an
  // httpOnly cookie, and embed it in the signed state so the callback can prove
  // the OAuth response belongs to this browser (CSRF defense).
  if (!redirect) {
    const nonce = randomBytes(32).toString("base64url");
    const state = encodeState({ kind: "web", nonce, ts: Date.now() });
    log.info("web oauth start");
    const res = NextResponse.redirect(getStravaAuthUrl(state));
    res.cookies.set(OAUTH_STATE_COOKIE, nonce, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 600, // 10 minutes to complete the login round-trip
    });
    return res;
  }

  if (!isAllowedRedirect(redirect)) {
    log.warn("rejected mobile start", { redirect });
    return NextResponse.json({ error: "invalid redirect" }, { status: 400 });
  }

  // PKCE: the app must commit to a verifier now, so the one-time code the
  // callback deep-links back is useless to any other app that intercepts it.
  const pkce = parseCodeChallenge(
    url.searchParams.get("code_challenge"),
    url.searchParams.get("code_challenge_method"),
  );
  if (!pkce.ok) {
    log.warn("rejected mobile start", { reason: pkce.error });
    return NextResponse.json({ error: pkce.error }, { status: 400 });
  }

  log.info("mobile oauth start", { redirect });
  const state = encodeState({
    kind: "mobile",
    redirect,
    codeChallenge: pkce.challenge,
    ts: Date.now(),
  });

  const params = new URLSearchParams({
    client_id: process.env.STRAVA_CLIENT_ID!,
    redirect_uri: process.env.STRAVA_REDIRECT_URI!,
    response_type: "code",
    // A custom URL scheme is not reserved for one app, so another app on the
    // device could start this flow with its own PKCE verifier. Forcing
    // Strava's consent screen means a sign-in never completes without the
    // athlete seeing and approving it.
    approval_prompt: "force",
    scope: "read,activity:read_all,profile:read_all",
    state,
  });

  return NextResponse.redirect(`https://www.strava.com/oauth/authorize?${params}`);
}
