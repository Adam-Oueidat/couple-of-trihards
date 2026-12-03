import { isDateNear } from "@trihards/core";
import Anthropic from "@anthropic-ai/sdk";
import { NextRequest } from "next/server";
import { readJson } from "@/lib/request-body";
import {
  chatLimiter,
  COACH_MODEL,
  createLogger,
  TRAINING_HISTORY_WEEKS,
} from "@trihards/core";
import { isAuthFailure, requireAuth } from "@/lib/auth";
import { withLimit } from "@/lib/api";

const log = createLogger("api:chat");

// A reply that rearranges more than this is one the athlete should confirm.
const MAX_CALENDAR_WRITES_PER_REPLY = 4;
import { getRecentActivities } from "@/lib/strava";
import {
  buildTrainingContext,
  COACH_SYSTEM_PROMPT,
  localDateOf,
  resolveToday,
} from "@/lib/coach";
import { summarizeAndStore } from "@/lib/coach-memory";
import {
  dayOfWeekOf,
  daysBetween,
  formatResolvedNow,
  resolveNow,
} from "@/lib/coach-dates";
import { addWorkout, validateWorkoutInput } from "@/lib/workouts";
import { moveSession } from "@/lib/plan-overrides";
import {
  analyzeTrainingBlocks,
  parseBlockAnalysisRequest,
} from "@/lib/block-analysis";
import {
  getConversation,
  getReplayHistory,
  getLatestConversation,
  getOrCreateConversation,
  lastInteractionTs,
  recapOf,
  saveMessage,
} from "@/lib/chat";
import { devMockEnabled } from "@/lib/strava-mock";
import { planMockReply } from "@/lib/coach-mock";
import {
  actionFromToolCall,
  activityLabel,
  encodeEvent,
  EVENT_STREAM_CONTENT_TYPE,
  type ActivityState,
  type CoachAction,
} from "@/lib/chat-events";

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const TOOLS: Anthropic.Tool[] = [
  {
    name: "get_current_datetime",
    description:
      "Returns the authoritative current date, local time, day of week and timezone for this athlete, resolved server-side from their device clock. This is the ONLY valid source for the current moment. Call it at the start of every conversation, and again before any time-dependent reasoning: days until the race, what 'this week' or 'tomorrow' means, how recent an activity is, whether a plan session is still upcoming or already done, and before choosing the date for add_workout. Never state or calculate from a date or time you remember — earlier turns in this conversation, the coach-memory section, and anything the athlete said previously all describe the past and may be days or months stale. Calling this tool is cheap; being wrong about the date is not.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "add_workout",
    description:
      "Add a swim, ride, or run workout to the athlete's training calendar. Only call this after you have assessed that the workout is compatible with the surrounding plan sessions and training load, and the athlete has clearly expressed they want it added. Call get_current_datetime first if you have not already this conversation — the date is computed relative to today, so a remembered today puts the session on the wrong day. The workout will appear on their calendar immediately.",
    input_schema: {
      type: "object",
      properties: {
        date: {
          type: "string",
          description:
            "Date in YYYY-MM-DD format, computed from the date get_current_datetime returned",
        },
        discipline: { type: "string", enum: ["swim", "ride", "run", "strength"] },
        name: {
          type: "string",
          description: "Short workout name, e.g. 'Easy swim - technique focus'",
        },
        distance_km: { type: "number", description: "Planned distance in km (optional)" },
        duration_min: { type: "number", description: "Planned duration in minutes (optional)" },
        notes: {
          type: "string",
          description: "Brief coaching notes: intent, intensity, what to watch for (optional)",
        },
      },
      required: ["date", "discipline", "name"],
    },
  },
  {
    name: "move_session",
    description:
      "Move an existing training-plan session to a different date on the athlete's calendar. The main use is correcting a session that was graded 'missed' only because the athlete trained on an adjacent day: the context section 'Sessions that look mis-dated' lists those pairs with the session id and the run that appears to match. Only call this after the athlete has confirmed the move — it rewrites their training record, so never move a session they have not agreed to, and never move one to hide a session they genuinely did not do. Pass the exact id from the session's [id: ...] marker in the context; ids are not guessable and a wrong one is rejected. Once moved, the session re-grades against that day's activity and stops reading as missed.",
    input_schema: {
      type: "object",
      properties: {
        session_id: {
          type: "string",
          description:
            "The session's id, copied exactly from its [id: ...] marker in the training-plan context",
        },
        new_date: {
          type: "string",
          description:
            "The date the session actually happened, YYYY-MM-DD — normally the date of the matching activity",
        },
        reason: {
          type: "string",
          description:
            "Short note on why it moved, shown to the athlete on the calendar, e.g. 'ran a day late'",
        },
      },
      required: ["session_id", "new_date"],
    },
  },
  {
    name: "analyze_training_blocks",
    description:
      "Compare the athlete's easy running across training blocks: easy pace, heart rate, efficiency (speed per heartbeat), pace inside one fixed heart-rate band, aerobic decoupling, time in zone, volume, training load and form — plus their latest easy runs read against the current block. Every number is computed server-side from their full Strava history, and each block-to-block comparison comes with a verdict (improved / worse / running easier / running harder / stable / not enough data) and the measured changes that could explain it. Call it whenever the athlete asks how their easy pace, aerobic base or running fitness is trending, whether it is getting better or worse, or why. With no arguments it compares the last three 6-week blocks. Pass `blocks` for specific periods (e.g. 'since I started the plan' vs the block before), using dates from get_current_datetime and the plan section.",
    input_schema: {
      type: "object",
      properties: {
        blocks: {
          type: "array",
          description:
            "Explicit periods to compare, 2-6 of them, non-overlapping. Overrides block_weeks/block_count.",
          items: {
            type: "object",
            properties: {
              from: { type: "string", description: "YYYY-MM-DD, inclusive" },
              to: { type: "string", description: "YYYY-MM-DD, inclusive" },
            },
            required: ["from", "to"],
          },
        },
        block_weeks: {
          type: "number",
          description: "Length of each block in weeks when blocks is omitted (1-12, default 6)",
        },
        block_count: {
          type: "number",
          description: "How many back-to-back blocks ending today (2-6, default 3)",
        },
      },
    },
  },
];

interface ClientMessage {
  role: "user" | "assistant";
  content: string;
}

function isValidMessages(value: unknown): value is ClientMessage[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 50 &&
    value.every(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.length > 0 &&
        m.content.length <= 8000,
    )
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth();
  if (isAuthFailure(auth)) return auth;
  const { userId } = auth;
  const limited = await withLimit(chatLimiter(), userId);
  if (limited) return limited;

  // Malformed JSON is the client's mistake: a 400, not a 500.
  const body = await readJson(request).catch(() => null);
  if (!body || !isValidMessages(body.messages)) {
    return new Response(JSON.stringify({ error: "Invalid messages" }), {
      status: 400,
    });
  }

  // Opt-in: `events: true` switches the body from plain text to NDJSON events,
  // so the web panel can show tool activity. Everything else keeps plain text.
  const events = body.events === true;

  const activities = await getRecentActivities(auth, TRAINING_HISTORY_WEEKS);
  // The browser sends its local date so the coach reasons in the athlete's
  // timezone rather than the server's UTC clock.
  const clientToday =
    // Only as a time-zone hint: it must sit within two days of the server's clock.
    isDateNear(body.today, 2, 2) ? body.today : undefined;
  // ...and its IANA timezone, which is what lets us report a *time* rather than
  // just a date. Callers that send neither (the planned mobile app, scripts)
  // still fall through to the activity-derived offset and then to server UTC.
  const clientTimezone =
    typeof body.timezone === "string" ? body.timezone : undefined;
  const today = resolveToday(clientToday, activities, clientTimezone);

  // `pnpm dev:mock` without an API key: answer from the canned mock coach
  // instead of failing every turn. devMockEnabled() is false outside `next dev`
  // and against any remote database, so this can never run in production; with
  // a key set, mock mode talks to the real coach as before.
  const mockCoach = devMockEnabled() && !process.env.ANTHROPIC_API_KEY;

  // When was the athlete last in any conversation? Read it before we touch the
  // DB so newly-logged activities can be flagged "new since we last spoke".
  const sinceTs = await lastInteractionTs(userId);

  // Resume the requested conversation only if it's from today. A prior-day
  // thread is stale (the source of date-confusion), so we open a fresh one —
  // the same backstop the client applies on mount.
  const requested =
    typeof body.conversationId === "string"
      ? await getConversation(userId, body.conversationId)
      : null;
  const isStale =
    requested !== null &&
    localDateOf(requested.lastMessageAt, activities) !== today;

  let conversationId: string;
  if (requested && !isStale) {
    conversationId = requested.id;
  } else {
    // Leaving a thread (cleared, or a new day): summarize it for memory, then
    // start fresh. Best-effort — never let summarization block the chat.
    const leaving = requested ?? (await getLatestConversation(userId));
    // The recap is written by the Anthropic API, so the mock coach skips it.
    if (leaving && !recapOf(leaving.summary) && !mockCoach) {
      await summarizeAndStore(
        userId,
        leaving,
        localDateOf(leaving.lastMessageAt, activities),
      );
    }
    conversationId = await getOrCreateConversation(userId);
  }

  log.info("chat turn", {
    userId,
    conversationId,
    newConversation: requested === null || isStale,
    messageLen: body.messages[body.messages.length - 1].content.length,
  });

  if (mockCoach) {
    return mockCoachTurn(
      request,
      userId,
      conversationId,
      body.messages[body.messages.length - 1].content,
      events,
    );
  }

  // Pass the already-resolved date, not the raw client one: it is the same
  // value the get_current_datetime tool will report, so the "Today is ..." line
  // in the context can never contradict the tool.
  const { identity, context: trainingContext } = await buildTrainingContext(
    auth,
    activities,
    today,
    // This conversation is left out of the recalled memory: its turns are
    // replayed verbatim below.
    { excludeConversationId: conversationId, sinceTs },
  );

  // Ordered stable → volatile, because caching is a strict prefix match and
  // anything after a breakpoint is re-read at full price. The breakpoints sit
  // on the two blocks that actually repeat: COACH_SYSTEM_PROMPT (identical for
  // every athlete) and the identity block (stable for the life of an account).
  // The training context deliberately carries no breakpoint — it holds today's
  // date, live CTL/ATL/TSB and the latest activities, so caching it would pay
  // the ~1.25x write premium on every turn and read back nothing.
  const system: Anthropic.TextBlockParam[] = [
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
  ];

  // Pull the latest user turn — that's the one we'll persist.
  const newUserMessage = body.messages[body.messages.length - 1];

  // Load the last 20 persisted rows (oldest → newest), snapped so the window
  // never splits a tool round, and convert to Anthropic MessageParam shape,
  // then append the just-arrived turn.
  const history = await getReplayHistory(userId, conversationId, 20);
  const persistedTurns: Anthropic.MessageParam[] = history.map((m) => ({
    role: m.role,
    content: m.content,
  }));
  const conversation: Anthropic.Beta.BetaMessageParam[] = [
    ...persistedTurns,
    { role: "user", content: newUserMessage.content },
  ];

  await saveMessage(userId, conversationId, "user", newUserMessage.content);

  const readable = new ReadableStream<Uint8Array>({
    async start(controller) {
      const wire = wireFor(controller, events);
      try {
        // Calendar changes the coach has made in this reply. Whatever is in
        // the prompt (an activity name, a plan note) can ask for more; the
        // cap is enforced here, not requested there.
        let calendarWrites = 0;
        for (let round = 0; round < 5; round++) {
          // Beta namespace for `block_binding`. Sonnet 5.5 ties a thinking
          // block to the exact system prompt, tools and earlier messages that
          // produced it, and this route changes two of those between turns: the
          // training context in `system` carries today's date and live load, and
          // history is a sliding window of the last 20 messages. Replaying a
          // stored block after either is a 400 on accounts the check is enforced
          // for. "drop_block" drops the blocks that no longer match instead —
          // those from earlier turns — while blocks from this turn's own tool
          // rounds, where nothing before them has changed, still reach the model.
          const stream = anthropic.beta.messages.stream({
            model: COACH_MODEL,
            betas: ["thinking-binding-controls-2026-08-01"],
            // Thinking and visible text share this budget, so it sits well clear
            // of a long reply. The response is streamed, so a high ceiling costs
            // nothing until it is actually used.
            max_tokens: 8000,
            // The coach weighs TSB against planned load, skip patterns and
            // proximity to key sessions before it will call add_workout. That is
            // the multi-factor judgment adaptive thinking exists for.
            // Cast: the pinned SDK does not type `block_binding` yet.
            thinking: {
              type: "adaptive",
              block_binding: { prefix_mismatch_behavior: "drop_block" },
            } as Anthropic.Beta.BetaThinkingConfigAdaptive,
            // Adaptive thinking already scales depth to the question, so medium
            // effort keeps an interactive chat responsive on the easy ones.
            output_config: { effort: "medium" },
            system,
            tools: TOOLS,
            messages: conversation,
          });

          for await (const event of stream) {
            if (
              event.type === "content_block_delta" &&
              event.delta.type === "text_delta"
            ) {
              wire.text(event.delta.text);
            } else if (
              event.type === "content_block_start" &&
              event.content_block.type === "tool_use"
            ) {
              // Announced as soon as the model commits to the call, before its
              // arguments have finished streaming: that is when the wait starts.
              wire.activity(event.content_block.id, event.content_block.name, "start");
            }
          }

          const final = await stream.finalMessage();

          // A turn that ran out of room or was refused is caught *before* it is
          // persisted. Either can leave a half-built tool_use block behind, and
          // storing one verbatim puts a tool_use with no matching tool_result
          // into the history — which the API then rejects on every later turn of
          // this conversation. Keep the text, drop the plumbing.
          if (
            final.stop_reason === "max_tokens" ||
            final.stop_reason === "refusal"
          ) {
            const textOnly = final.content.filter(
              (block): block is Anthropic.TextBlock => block.type === "text",
            );
            if (textOnly.length > 0) {
              await saveMessage(userId, conversationId, "assistant", textOnly);
            }
            if (final.stop_reason === "refusal") {
              // stop_details is populated only on a refusal — it is null for
              // every other stop reason.
              log.warn("coach turn refused", {
                userId,
                conversationId,
                category: final.stop_details?.category,
              });
              wire.text("\n\n[I can't help with that one — try asking a different way.]");
            } else {
              log.warn("coach reply truncated", { userId, conversationId });
              wire.text("\n\n[Reply cut short — ask me to carry on.]");
            }
            break;
          }

          // Persist the full assistant turn (text + thinking + tool_use blocks).
          // Verbatim matters: thinking blocks have to round-trip unchanged when
          // the conversation continues on the same model.
          await saveMessage(userId, conversationId, "assistant", final.content);

          if (final.stop_reason !== "tool_use") break;

          // Each tool_use block is an independent write (addWorkout inserts a
          // distinct row), so execute them concurrently. `.map` preserves order,
          // so tool_result blocks still line up with their tool_use ids.
          const toolUses = final.content.filter(
            (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
          );
          const toolResults: Anthropic.ToolResultBlockParam[] = await Promise.all(
            toolUses.map(async (block) => {
              let result: string;
              if (block.name === "get_current_datetime") {
                // Resolved at call time, not at request time: a long tool loop
                // can outlive the minute the request arrived in.
                result = formatResolvedNow(
                  resolveNow({
                    activities,
                    timezone: clientTimezone,
                    clientToday,
                  }),
                );
              } else if (
                (block.name === "add_workout" || block.name === "move_session") &&
                ++calendarWrites > MAX_CALENDAR_WRITES_PER_REPLY
              ) {
                log.warn("coach calendar change refused: per-reply cap", {
                  userId,
                  tool: block.name,
                });
                result = `Not done: at most ${MAX_CALENDAR_WRITES_PER_REPLY} calendar changes per reply. Tell the athlete which changes were made and which were not, and ask them to confirm the rest in their next message.`;
              } else if (block.name === "add_workout") {
                try {
                  const input = validateWorkoutInput(block.input);
                  const workout = await addWorkout(userId, input, "coach");
                  log.info("coach added workout", {
                    userId,
                    workoutId: workout.id,
                    date: workout.date,
                    discipline: workout.discipline,
                  });
                  // Echo the day back relative to today so an off-by-one from a
                  // remembered date is visible to the coach (and correctable in
                  // the same turn) instead of silently landing on the calendar.
                  const offsetDays = daysBetween(today, workout.date);
                  const when =
                    offsetDays === 0
                      ? "today"
                      : offsetDays > 0
                        ? `${offsetDays} day(s) from today (${today})`
                        : `${-offsetDays} day(s) in the past — today is ${today}`;
                  result = `Added to calendar: ${workout.name} (${workout.discipline}) on ${workout.date} (${dayOfWeekOf(workout.date)}), ${when}`;
                } catch (err) {
                  log.warn("add_workout tool failed", {
                    userId,
                    error: err instanceof Error ? err.message : String(err),
                  });
                  result = `Failed to add workout: ${err instanceof Error ? err.message : "unknown error"}`;
                }
              } else if (block.name === "move_session") {
                try {
                  // Model-generated arguments: shape-check here, and moveSession
                  // additionally verifies the id belongs to this athlete's plan.
                  const input = block.input as Record<string, unknown>;
                  if (typeof input.session_id !== "string" || !input.session_id)
                    throw new Error("session_id required");
                  if (typeof input.new_date !== "string")
                    throw new Error("new_date required");

                  const moved = await moveSession(
                    userId,
                    input.session_id,
                    input.new_date,
                    typeof input.reason === "string" ? input.reason : undefined,
                  );
                  log.info("coach moved session", {
                    userId,
                    sessionId: input.session_id,
                    from: moved.from,
                    to: moved.to,
                  });
                  result = `Moved "${moved.name}" from ${moved.from} (${dayOfWeekOf(moved.from)}) to ${moved.to} (${dayOfWeekOf(moved.to)}). It will re-grade against that day's activity.`;
                } catch (err) {
                  log.warn("move_session tool failed", {
                    userId,
                    error: err instanceof Error ? err.message : String(err),
                  });
                  result = `Failed to move session: ${err instanceof Error ? err.message : "unknown error"}`;
                }
              } else if (block.name === "analyze_training_blocks") {
                try {
                  result = await analyzeTrainingBlocks(
                    auth,
                    activities,
                    today,
                    parseBlockAnalysisRequest(block.input),
                  );
                  log.info("coach analyzed blocks", { userId, chars: result.length });
                } catch (err) {
                  log.warn("analyze_training_blocks tool failed", {
                    userId,
                    error: err instanceof Error ? err.message : String(err),
                  });
                  result = `Failed to analyze blocks: ${err instanceof Error ? err.message : "unknown error"}`;
                }
              } else {
                log.warn("unknown tool requested", { userId, name: block.name });
                result = `Unknown tool: ${block.name}`;
              }
              const failed = /^(Failed|Unknown tool)\b/.test(result);
              wire.activity(
                block.id,
                block.name,
                failed ? "failed" : "done",
                actionFromToolCall(block, result) ?? undefined,
              );
              return {
                type: "tool_result" as const,
                tool_use_id: block.id,
                content: result,
              };
            }),
          );

          // Persist the tool_result turn so the next request can replay it.
          await saveMessage(userId, conversationId, "user", toolResults);

          conversation.push({ role: "assistant", content: final.content });
          conversation.push({ role: "user", content: toolResults });
          wire.text("\n\n");
        }
        controller.close();
      } catch (err) {
        log.error("chat stream failed", err);
        controller.error(err);
      }
    },
  });

  return streamedReply(readable, conversationId, events);
}

// Writes a turn to the response in whichever format the client asked for.
// Plain text carries only the reply; the event format also carries activity.
function wireFor(
  controller: ReadableStreamDefaultController<Uint8Array>,
  events: boolean,
) {
  const encoder = new TextEncoder();
  return {
    text(v: string) {
      controller.enqueue(encoder.encode(events ? encodeEvent({ t: "text", v }) : v));
    },
    activity(id: string, tool: string, state: ActivityState, action?: CoachAction) {
      const label = activityLabel(tool);
      if (!events || !label) return;
      controller.enqueue(
        encoder.encode(encodeEvent({ t: "activity", id, tool, state, label, action })),
      );
    },
  };
}

// The wire format for a chat turn, real or mock: a streamed body (plain text,
// or NDJSON events when the client opted in) and the conversation id in a header.
function streamedReply(
  readable: ReadableStream<Uint8Array>,
  conversationId: string,
  events: boolean,
): Response {
  return new Response(readable, {
    headers: {
      "Content-Type": events ? EVENT_STREAM_CONTENT_TYPE : "text/plain; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Conversation-Id": conversationId,
    },
  });
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

// A chat turn answered by the canned coach in lib/coach-mock.ts. It runs no
// tools and writes nothing but the two chat rows a real turn writes: the
// athlete's message, then the assistant reply as a single text block (the shape
// the real loop stores), so /api/chat/history shows the exchange after a
// reload. Like the real path, a stream that fails or is aborted stores no reply.
async function mockCoachTurn(
  request: NextRequest,
  userId: string,
  conversationId: string,
  message: string,
  events: boolean,
): Promise<Response> {
  const plan = planMockReply(message);
  if (plan.triggers.error) {
    log.info("mock coach failed on request", { userId, conversationId });
    return new Response(
      JSON.stringify({ error: "Mock coach: simulated failure (/error)" }),
      { status: 500 },
    );
  }

  await saveMessage(userId, conversationId, "user", message);

  // "/tool" in the message plays a tool call through the event format: a
  // running line, then a confirmation. Nothing is written to the calendar.
  const fakeTool = /(^|\s)\/tool(\s|$)/i.test(message);
  // Stop on either signal: the request's abort, or the body being cancelled.
  const stop = new AbortController();
  request.signal.addEventListener("abort", () => stop.abort(), { once: true });

  const readable = new ReadableStream<Uint8Array>({
    async start(controller) {
      const wire = wireFor(controller, events);
      try {
        if (fakeTool) {
          await pause(plan.firstDelayMs, stop.signal);
          wire.activity("mock-tool", "add_workout", "start");
          await pause(1500, stop.signal);
          if (stop.signal.aborted) return;
          wire.activity("mock-tool", "add_workout", "done", {
            kind: "workout_added",
            name: "Mock easy swim (not saved)",
            date: new Date().toISOString().slice(0, 10),
            discipline: "swim",
          });
        }
        for (let i = 0; i < plan.chunks.length; i++) {
          await pause(i === 0 ? plan.firstDelayMs : plan.chunkDelayMs, stop.signal);
          if (stop.signal.aborted) return;
          if (plan.failAfterChunks !== null && i >= plan.failAfterChunks) {
            throw new Error("Mock coach: simulated stream failure (/cutoff)");
          }
          wire.text(plan.chunks[i]);
        }
        await saveMessage(userId, conversationId, "assistant", [
          { type: "text", text: plan.reply },
        ]);
        log.info("mock coach answered", {
          userId,
          conversationId,
          reply: plan.replyId,
          chars: plan.reply.length,
          slow: plan.triggers.slow,
        });
        controller.close();
      } catch (err) {
        log.error("chat stream failed", err);
        controller.error(err);
      }
    },
    cancel() {
      stop.abort();
    },
  });

  return streamedReply(readable, conversationId, events);
}
