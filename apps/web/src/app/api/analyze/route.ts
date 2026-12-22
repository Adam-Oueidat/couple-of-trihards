import Anthropic from "@anthropic-ai/sdk";
import { after, NextRequest } from "next/server";
import { readJson } from "@/lib/request-body";
import {
  activityMetrics,
  analyzeLimiter,
  ANALYSIS_FALLBACK_MODEL,
  ANALYSIS_MODEL,
  createLogger,
  TRAINING_HISTORY_WEEKS,
} from "@trihards/core";
import { isAuthFailure, requireAuth } from "@/lib/auth";
import { withLimit } from "@/lib/api";

const log = createLogger("api:analyze");
import {
  getActivityDetail,
  getActivityStreams,
  getAthleteDetail,
  getRecentActivities,
} from "@/lib/strava";
import { ownsActivityIn } from "@/lib/activity-access";
import {
  buildActivityAnalysisRequest,
  buildTrainingContext,
  COACH_SYSTEM_PROMPT,
  resolveToday,
} from "@/lib/coach";
import { saveAnalysis } from "@/lib/analyses";
import { updatePersonalBests } from "@/lib/personal-bests";
import { learnFromAthlete } from "@/lib/brain-notes";
import { getActivityNote } from "@/lib/activity-notes";

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export async function POST(request: NextRequest) {
  const auth = await requireAuth();
  if (isAuthFailure(auth)) return auth;
  const { userId } = auth;
  const limited = await withLimit(analyzeLimiter(), userId);
  if (limited) return limited;

  // Malformed JSON is the client's mistake: a 400, not a 500.
  const body = await readJson(request).catch(() => null);
  const activityId = Number(body?.activityId);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return new Response(JSON.stringify({ error: "Invalid activity id" }), {
      status: 400,
    });
  }

  log.info("analyze start", { userId, activityId });
  // The caller's own activity list doubles as the authorization check: an id
  // that isn't in it isn't theirs to analyze. Checking before fetching the
  // detail also avoids spending a Strava read on a request we will reject.
  // 404 rather than 403 — a 403 would confirm the activity exists.
  const activities = await getRecentActivities(auth, TRAINING_HISTORY_WEEKS);
  if (!ownsActivityIn(activities, activityId)) {
    log.warn("rejected activity not owned by caller", { userId, activityId });
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  }

  // Streams and the athlete's FTP are what turn a ride into power, NP, IF and
  // TSS and a run into cadence and drift — without them the coach only ever
  // saw averages. Both are cached by the activity modal that launched this.
  // The athlete's private TriLog note on this activity goes into the request
  // beside the Strava description. It already reached the coach's notes when it
  // was saved (api/activities/[id]/note), so it is not learned from again here.
  const [detail, streams, athlete, note] = await Promise.all([
    getActivityDetail(auth, activityId),
    getActivityStreams(auth, activityId),
    getAthleteDetail(auth).catch(() => null),
    getActivityNote(userId, String(activityId)),
  ]);
  await updatePersonalBests(userId, detail);
  // What the athlete wrote on their own activity ("left calf tight from 8 km")
  // is something they said, so it goes to the coach's notes like a chat does.
  // Off the request path: it never rejects, and the analysis does not wait on it.
  const description = detail.description?.trim();
  if (description) {
    const learn = () =>
      learnFromAthlete(userId, {
        source: "activity_note",
        date: detail.start_date_local.split("T")[0],
        text: `Activity "${detail.name}", description: ${description}`,
        // A Strava description is not necessarily the athlete's own words.
        unverified: true,
      });
    try {
      after(learn);
    } catch {
      void learn();
    }
  }
  const metrics = activityMetrics(detail, streams, {
    ftp: athlete?.ftp,
    weight: athlete?.weight,
  });
  // buildTrainingContext brings the coach's whole memory with it (lib/brain.ts),
  // so a rest day or a reshaped week agreed in chat is in front of the analysis
  // and the report does not prescribe what the athlete has already done.
  const today = resolveToday(undefined, activities);
  const { identity, context: trainingContext } = await buildTrainingContext(
    auth,
    activities,
    today,
  );

  // Beta namespace for `fallbacks`: a classifier false positive is re-run on
  // the fallback model inside the same call rather than losing the analysis.
  const stream = anthropic.beta.messages.stream({
    model: ANALYSIS_MODEL,
    betas: ["server-side-fallback-2026-06-01"],
    fallbacks: [{ model: ANALYSIS_FALLBACK_MODEL }],
    // Thinking and visible text share this budget. Streamed, so headroom is free
    // until it is used.
    max_tokens: 4000,
    thinking: { type: "adaptive" },
    // Medium, set explicitly (it is also the default on Opus 5.5 and 5.6).
    // Measured on Opus 5.5: against `high` on the same four activities it caught
    // the same things — the zones, the race already being run, the
    // long-measuring watch — for ~5% less and faster.
    output_config: { effort: "medium" },
    // Stable → volatile, with the breakpoints on the two repeating blocks.
    // See the same construction in app/api/chat/route.ts for the reasoning.
    system: [
      {
        type: "text",
        text: COACH_SYSTEM_PROMPT,
        cache_control: { type: "ephemeral" },
      },
      {
        type: "text",
        text: identity,
        cache_control: { type: "ephemeral" },
      },
      { type: "text", text: trainingContext },
    ],
    messages: [
      {
        role: "user",
        content: buildActivityAnalysisRequest(detail, metrics, note?.text ?? null),
      },
    ],
  });

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      try {
        let fullText = "";
        for await (const event of stream) {
          if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            fullText += event.delta.text;
            controller.enqueue(encoder.encode(event.delta.text));
          }
        }
        // Saved analyses are replayed into every later coach prompt by
        // getRecentAnalyses ("stay consistent with it"), so a truncated or
        // refused one would become permanent context. Only a finished analysis
        // is worth keeping.
        const final = await stream.finalMessage();
        if (final.stop_reason !== "end_turn") {
          log.warn("analysis not saved", {
            userId,
            activityId,
            stopReason: final.stop_reason,
            category: final.stop_details?.category,
          });
          controller.enqueue(
            encoder.encode(
              final.stop_reason === "refusal"
                ? "\n\n[This activity could not be analysed.]"
                : "\n\n[Analysis cut short — try again.]",
            ),
          );
        } else if (fullText.length > 0) {
          await saveAnalysis(userId, activityId, fullText);
          log.info("analysis saved", { userId, activityId, length: fullText.length });
        }
        controller.close();
      } catch (err) {
        log.error("analysis stream failed", err);
        controller.error(err);
      }
    },
  });

  return new Response(readable, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}
