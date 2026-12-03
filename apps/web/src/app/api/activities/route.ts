import { NextRequest, NextResponse } from "next/server";
import { createLogger, defaultLimiter, TRAINING_HISTORY_WEEKS } from "@trihards/core";
import { isAuthFailure, requireAuth } from "@/lib/auth";
import { withLimit } from "@/lib/api";
import { getRecentActivities } from "@/lib/strava";
import { MAX_WEEKS, parseWeeks } from "./weeks";

const log = createLogger("api:activities");

export async function GET(request: NextRequest) {
  const auth = await requireAuth();
  if (isAuthFailure(auth)) return auth;
  const limited = await withLimit(defaultLimiter(), auth.userId);
  if (limited) return limited;

  const weeks = parseWeeks(new URL(request.url).searchParams.get("weeks"));
  if (weeks === null) {
    return NextResponse.json(
      { error: `weeks must be an integer between 1 and ${MAX_WEEKS}` },
      { status: 400 },
    );
  }

  try {
    // Every window is cut from the one cached history row. Fetching each
    // `weeks` value on its own made 52 separate Strava walks available to one
    // athlete, against a read budget the whole app shares.
    const history = await getRecentActivities(auth, TRAINING_HISTORY_WEEKS);
    const cutoff = Date.now() - weeks * 7 * 24 * 3600 * 1000;
    const activities =
      weeks >= TRAINING_HISTORY_WEEKS
        ? history
        : history.filter((a) => new Date(a.start_date).getTime() >= cutoff);
    return NextResponse.json(activities);
  } catch (err) {
    log.error("failed to fetch activities", err);
    return NextResponse.json({ error: "Failed to fetch activities" }, { status: 500 });
  }
}
