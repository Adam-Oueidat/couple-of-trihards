import { NextRequest, NextResponse } from "next/server";
import { MAX_ANON_JSON_BYTES, readJson } from "@/lib/request-body";
import { anonLimiter, createLogger } from "@trihards/core";
import { claimLicense, getDb } from "@trihards/db";
import { isAuthFailure, requireUserId } from "@/lib/auth";
import { clientIp, withLimit } from "@/lib/api";
import { KEY_RE, hashLicenseKey } from "@/lib/license-key";

const log = createLogger("license");

export async function POST(request: NextRequest) {
  const limited = await withLimit(anonLimiter(), clientIp(request));
  if (limited) return limited;

  const auth = await requireUserId();
  if (isAuthFailure(auth)) return auth;

  const body = await readJson(request, MAX_ANON_JSON_BYTES).catch(() => null);
  const key = typeof body?.key === "string" ? body.key.trim().toUpperCase() : "";
  if (!KEY_RE.test(key)) {
    return NextResponse.json({ error: "invalid key format" }, { status: 400 });
  }

  // One atomic claim: the key must still be unbound AND the athlete must hold
  // no live licence, both checked under the write lock (see claimLicense), so
  // two simultaneous requests can neither share a key nor burn a second one.
  const result = await claimLicense(getDb(), auth.userId, hashLicenseKey(key));
  if (!result.ok && result.reason === "already_licensed") {
    log.info("license activation skipped, already licensed", { userId: auth.userId });
    return NextResponse.json(
      { error: "This account already has an active license.", reason: "already_licensed" },
      { status: 409 },
    );
  }
  if (!result.ok) {
    log.warn("license claim failed", { userId: auth.userId });
    return NextResponse.json(
      { error: "invalid, expired, or already-used key" },
      { status: 400 },
    );
  }

  log.info("license activated", { userId: auth.userId, licenseId: result.licenseId });
  return NextResponse.json({ ok: true });
}
