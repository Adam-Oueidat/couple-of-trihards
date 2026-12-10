import { NextRequest, NextResponse } from "next/server";
import { calendarFeedLimiter, createLogger, defaultLimiter } from "@trihards/core";
import { appOrigin, clientIp, withLimit } from "@/lib/api";
import { renderFeed, resolveFeedToken, tokenFromFileName } from "@/lib/calendar-feed";

const log = createLogger("calendar-feed-route");

/**
 * The athlete's calendar subscription: `GET /api/calendar/feed/<token>.ics`.
 * Calendar apps cannot sign in, so the secret in the path is the credential.
 * Every failure is the same bare 404, so the response never says whether a
 * token exists.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  // Per IP before the lookup, so guessing at links is bounded like every other
  // anonymous route; then per athlete once the link is known.
  const byIp = await withLimit(calendarFeedLimiter(), clientIp(request));
  if (byIp) return byIp;

  const { file } = await params;
  const token = tokenFromFileName(file);
  const userId = token ? await resolveFeedToken(token) : null;
  if (!userId) return new NextResponse("Not found", { status: 404 });

  const limited = await withLimit(defaultLimiter(), `calendar-feed:${userId}`);
  if (limited) return limited;

  try {
    const body = await renderFeed(userId, `${appOrigin(request)}/dashboard/calendar`);
    return new NextResponse(body, {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="trilog.ics"',
        // Not cached anywhere: a reset or turned-off link must stop serving at
        // once, and calendar apps poll on their own schedule anyway.
        "Cache-Control": "no-store",
        // The URL is a secret: keep it out of referrers and search indexes.
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (err) {
    log.error("failed to render calendar feed", { userId, error: String(err) });
    return new NextResponse("Calendar unavailable", { status: 500 });
  }
}
