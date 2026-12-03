import { NextRequest, NextResponse } from "next/server";
import {
  activityMetrics,
  createLogger,
  defaultLimiter,
  observedMaxHr,
  stravaReadLimiter,
  resolveZoneModel,
  TRAINING_HISTORY_WEEKS,
} from "@trihards/core";
import {
  activityIsCached,
  getActivityDetail,
  getActivityStreams,
  getAthleteDetail,
  getAthleteZones,
  getRecentActivities,
} from "@/lib/strava";
import { ownsActivity } from "@/lib/activity-access";
import { isAuthFailure, requireAuth } from "@/lib/auth";
import { withLimit } from "@/lib/api";
import { getAnalysis } from "@/lib/analyses";
import { updatePersonalBests } from "@/lib/personal-bests";

const log = createLogger("api:activities");

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth();
  if (isAuthFailure(auth)) return auth;
  const limited = await withLimit(defaultLimiter(), auth.userId);
  if (limited) return limited;

  const { id } = await params;
  const activityId = Number(id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return NextResponse.json({ error: "Invalid activity id" }, { status: 400 });
  }

  // Activity ids are global and guessable, so proving who the caller is does
  // not establish that this activity is theirs. 404 rather than 403 — a 403
  // would confirm the activity exists.
  if (!(await ownsActivity(auth, activityId))) {
    log.warn("rejected activity not owned by caller", { userId: auth.userId, activityId });
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // An uncached open is two reads from the Strava quota every athlete shares,
  // so it is charged to a budget far tighter than the default one.
  if (!activityIsCached(auth, activityId)) {
    const readLimited = await withLimit(stravaReadLimiter(), auth.userId);
    if (readLimited) return readLimited;
  }

  try {
    const [activity, streams, analysis, athlete, athleteZones, history] = await Promise.all([
      getActivityDetail(auth, activityId),
      getActivityStreams(auth, activityId),
      getAnalysis(auth.userId, activityId),
      // FTP and weight turn power into intensity, TSS and W/kg. Cached, and
      // allowed to fail: a ride without them still has its watts.
      getAthleteDetail(auth).catch(() => null),
      // Heart-rate zones colour the session's shape and its HR figures. Both
      // reads are cached (the ownership check above already loaded the
      // history) and both may fail: the modal then simply stays uncoloured.
      getAthleteZones(auth).catch(() => null),
      getRecentActivities(auth, TRAINING_HISTORY_WEEKS).catch(() => []),
    ]);
    await updatePersonalBests(auth.userId, activity);
    const metrics = activityMetrics(activity, streams, {
      ftp: athlete?.ftp,
      weight: athlete?.weight,
    });
    const zones = resolveZoneModel(athleteZones, observedMaxHr(history));
    const hrZoneFloors = zones.source === "none" ? null : zones.floors;
    return NextResponse.json({ activity, streams, analysis, metrics, hrZoneFloors });
  } catch (err) {
    log.error("failed to fetch activity detail", err);
    return NextResponse.json(
      { error: "Failed to fetch activity detail" },
      { status: 500 },
    );
  }
}
