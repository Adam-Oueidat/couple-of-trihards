import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { appOrigin } from "@/lib/api";
import { revokeMobileToken } from "@/lib/mobile-tokens";

/**
 * Sign out. The web app posts a form and is redirected home with its cookie
 * cleared. The mobile app sends its bearer token, which is revoked so it stops
 * working at once; `?everywhere=1` revokes every token of that athlete (a lost
 * phone, signed out from another device).
 */
export async function POST(request: NextRequest) {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (bearer) {
    const everywhere = request.nextUrl.searchParams.get("everywhere") === "1";
    await revokeMobileToken(bearer, everywhere);
    // The same answer whether or not the token was known: nothing to probe.
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  }
  const session = await getSession();
  session.destroy();
  return NextResponse.redirect(new URL("/", appOrigin(request)));
}
