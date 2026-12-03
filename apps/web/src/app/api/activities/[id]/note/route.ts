import { after, NextRequest, NextResponse } from "next/server";
import { readJson } from "@/lib/request-body";
import {
  createLogger,
  defaultLimiter,
  TRAINING_HISTORY_WEEKS,
  type StravaActivity, learnLimiter } from "@trihards/core";
import { getRecentActivities } from "@/lib/strava";
import { isAuthFailure, requireAuth, type AuthResult } from "@/lib/auth";
import { withLimit } from "@/lib/api";
import { getAnalysis } from "@/lib/analyses";
import {
  deleteActivityNote,
  getActivityNote,
  MAX_ACTIVITY_NOTE_CHARS,
  saveActivityNote,
} from "@/lib/activity-notes";
import { learnFromAthlete } from "@/lib/brain-notes";

const log = createLogger("api:activity-note");

type Params = { params: Promise<{ id: string }> };

// Auth, rate limit, id validation and ownership, shared by every method. The
// note itself is keyed by user, so ownership is not what keeps notes private;
// it keeps the endpoint from storing notes on other athletes' activity ids and
// gives the PUT the activity's name and date for the coach's memory.
async function resolve(
  params: Params["params"],
): Promise<
  | { response: NextResponse }
  | { auth: Exclude<AuthResult, NextResponse>; activityId: string; activity: StravaActivity }
> {
  const auth = await requireAuth();
  if (isAuthFailure(auth)) return { response: auth };
  const limited = await withLimit(defaultLimiter(), auth.userId);
  if (limited) return { response: limited };

  const { id } = await params;
  const activityId = Number(id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return {
      response: NextResponse.json({ error: "Invalid activity id" }, { status: 400 }),
    };
  }

  // 404 rather than 403, as in the neighbouring routes: a 403 would confirm
  // the activity exists.
  const activities = await getRecentActivities(auth, TRAINING_HISTORY_WEEKS);
  const activity = activities.find((a) => a.id === activityId);
  if (!activity) {
    log.warn("rejected activity not owned by caller", { userId: auth.userId, activityId });
    return { response: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  }
  return { auth, activityId: String(activityId), activity };
}

export async function GET(_request: NextRequest, { params }: Params) {
  const r = await resolve(params);
  if ("response" in r) return r.response;
  const { auth, activityId } = r;

  const [note, analysis] = await Promise.all([
    getActivityNote(auth.userId, activityId),
    getAnalysis(auth.userId, Number(activityId)),
  ]);
  return NextResponse.json({
    note: note ? { text: note.text, updatedAt: note.updatedAt } : null,
    analysisAt: analysis ? Math.floor(Date.parse(analysis.createdAt) / 1000) : null,
  });
}

export async function PUT(request: NextRequest, { params }: Params) {
  const r = await resolve(params);
  if ("response" in r) return r.response;
  const { auth, activityId, activity } = r;

  const body = await readJson(request).catch(() => null);
  if (typeof body?.text !== "string") {
    return NextResponse.json({ error: "text must be a string" }, { status: 400 });
  }
  const text = body.text.trim();
  if (text.length > MAX_ACTIVITY_NOTE_CHARS) {
    return NextResponse.json(
      { error: `Note is longer than ${MAX_ACTIVITY_NOTE_CHARS} characters` },
      { status: 400 },
    );
  }
  if (!text) {
    await deleteActivityNote(auth.userId, activityId);
    return NextResponse.json({ note: null });
  }

  const previous = await getActivityNote(auth.userId, activityId);
  const note = await saveActivityNote(auth.userId, activityId, text);

  // The note is something the athlete said, so it reaches the coach's shared
  // memory the way the Strava description does in api/analyze: after the
  // response, never blocking or failing the save (learnFromAthlete does not
  // throw), and only when the text actually changed.
  if (previous?.text !== note.text) {
    const learn = () =>
      learnFromAthlete(auth.userId, {
        source: "activity_note",
        date: activity.start_date_local.split("T")[0],
        // Only the note is the athlete's own words. The activity's name comes
        // from Strava (a sync app or a group activity can set it), and this
        // pass may update and retire notes, so the name stays out of it; the
        // date and sport say which session the note is about.
        text: `On their ${activity.sport_type} that day they wrote a private note: ${note.text}`,
      });
    // The learning is a model call and this route is on the generous default
    // limit, so it has its own budget. Over it, the note is saved and the
    // learning skipped; the analysis still reads the note itself.
    const budget = await learnLimiter().limit(auth.userId);
    try {
      if (budget.success) after(learn);
    } catch {
      void learn();
    }
  }

  return NextResponse.json({ note: { text: note.text, updatedAt: note.updatedAt } });
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  const r = await resolve(params);
  if ("response" in r) return r.response;
  await deleteActivityNote(r.auth.userId, r.activityId);
  return NextResponse.json({ note: null });
}
