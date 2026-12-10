import { NextRequest, NextResponse } from "next/server";
import { defaultLimiter } from "@trihards/core";
import { isAuthFailure, requireAuth } from "@/lib/auth";
import { appOrigin, withLimit } from "@/lib/api";
import { deleteFeed, feedPath, getFeedState, rotateFeedToken } from "@/lib/calendar-feed";

/**
 * The signed-in athlete's calendar subscription link.
 *   GET    → { active, url }: url is null when the feed is off, or when it is
 *            on but its link cannot be shown again (see getFeedState)
 *   POST   → turns the feed on, or replaces the link (the old one stops working)
 *   DELETE → turns the feed off
 */
async function gate() {
  const auth = await requireAuth();
  if (isAuthFailure(auth)) return { error: auth as NextResponse };
  const limited = await withLimit(defaultLimiter(), auth.userId);
  if (limited) return { error: limited };
  return { userId: auth.userId };
}

function feedUrl(request: NextRequest, token: string | null): string | null {
  return token ? `${appOrigin(request)}${feedPath(token)}` : null;
}

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const g = await gate();
  if (g.error) return g.error;
  const { active, token } = await getFeedState(g.userId);
  return NextResponse.json({ active, url: feedUrl(request, token) }, { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const g = await gate();
  if (g.error) return g.error;
  const url = feedUrl(request, await rotateFeedToken(g.userId));
  return NextResponse.json({ active: true, url }, { headers: NO_STORE });
}

export async function DELETE() {
  const g = await gate();
  if (g.error) return g.error;
  await deleteFeed(g.userId);
  return NextResponse.json({ active: false, url: null }, { headers: NO_STORE });
}
