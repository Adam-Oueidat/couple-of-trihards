import { NextRequest, NextResponse } from "next/server";
import { createLogger, defaultLimiter } from "@trihards/core";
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

  // Each distinct value is its own cache row and its own Strava walk, and NaN
  // used to make the walk unbounded (`after` = NaN fetches the whole history).
  const weeks = parseWeeks(new URL(request.url).searchParams.get("weeks"));
  if (weeks === null) {
    return NextResponse.json(
      { error: `weeks must be an integer between 1 and ${MAX_WEEKS}` },
      { status: 400 },
    );
  }

  try {
    const activities = await getRecentActivities(auth, weeks);
    return NextResponse.json(activities);
  } catch (err) {
    log.error("failed to fetch activities", err);
    return NextResponse.json({ error: "Failed to fetch activities" }, { status: 500 });
  }
}
