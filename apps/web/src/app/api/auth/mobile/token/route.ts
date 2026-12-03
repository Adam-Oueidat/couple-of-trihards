import { and, eq, isNull } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { MAX_ANON_JSON_BYTES, readJson } from "@/lib/request-body";
import { anonLimiter, createLogger } from "@trihards/core";
import { getDb, licenses } from "@trihards/db";
import { clientIp, withLimit } from "@/lib/api";
import { isValidCodeVerifier, redeemMobileAuthCode } from "@/lib/mobile-auth-codes";
import { mintMobileToken } from "@/lib/mobile-tokens";

const log = createLogger("auth:mobile-token");

// The second half of the mobile OAuth flow: trade the one-time code from the
// deep link, plus the PKCE verifier only the app that started the login holds,
// for a bearer token. See lib/mobile-auth-codes.ts.
export async function POST(request: NextRequest) {
  // Its own bucket, so code guessing cannot spend the shared anonymous budget
  // and the rest of the anonymous traffic cannot lock out a login.
  const limited = await withLimit(anonLimiter(), `mobile-token:${clientIp(request)}`);
  if (limited) return limited;

  const body = await readJson(request, MAX_ANON_JSON_BYTES).catch(() => null);
  const code = typeof body?.code === "string" ? body.code : "";
  const verifier = body?.code_verifier;
  if (!code || code.length > 256 || !isValidCodeVerifier(verifier)) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const userId = await redeemMobileAuthCode(code, verifier);
  if (!userId) {
    return NextResponse.json({ error: "invalid_grant" }, { status: 400 });
  }

  const token = await mintMobileToken(userId);
  const [activeLicense] = await getDb()
    .select({ id: licenses.id })
    .from(licenses)
    .where(and(eq(licenses.boundUserId, userId), isNull(licenses.revokedAt)));

  log.info("mobile code exchanged", { userId, needsLicense: !activeLicense });
  return NextResponse.json(
    { token, needs_license: !activeLicense },
    { headers: { "Cache-Control": "no-store" } },
  );
}
