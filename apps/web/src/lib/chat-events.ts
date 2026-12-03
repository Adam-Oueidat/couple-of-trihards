// The chat stream's opt-in event format, shared by the route and the web
// panel. Pure: no server or DOM imports.
//
// By default /api/chat streams plain text, which is what any client that just
// prints the body expects. A client that sends `events: true` gets
// newline-delimited JSON instead, one event per line, so it can also show what
// the coach is doing (running a tool) and what it changed (a workout added, a
// session moved).

/** Something the coach changed or produced, worth confirming to the athlete. */
export type CoachAction =
  | { kind: "workout_added"; name: string; date: string; discipline: string }
  | { kind: "session_moved"; name: string; from: string; to: string };

export type ActivityState = "start" | "done" | "failed";

export type ChatEvent =
  | { t: "text"; v: string }
  | {
      t: "activity";
      /** The tool call's id: start and done/failed events share it. */
      id: string;
      tool: string;
      state: ActivityState;
      /** Present-tense line for the running state, e.g. "Adding to your calendar". */
      label: string;
      action?: CoachAction;
    };

export const EVENT_STREAM_CONTENT_TYPE = "application/x-ndjson; charset=utf-8";

// Tools the athlete should see running. get_current_datetime is left out: it
// runs on nearly every turn and takes no time, so a line for it is noise.
const ACTIVITY_LABELS: Record<string, string> = {
  add_workout: "Adding to your calendar",
  move_session: "Moving the session",
  analyze_training_blocks: "Comparing your training blocks",
};

/** The line to show while `tool` runs, or null for tools that stay silent. */
export function activityLabel(tool: string): string | null {
  return ACTIVITY_LABELS[tool] ?? null;
}

export function encodeEvent(event: ChatEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/**
 * Reassembles events from a chunked NDJSON body: a chunk can end mid-line, so
 * the tail is held until its newline arrives. Lines that are not valid events
 * are skipped rather than thrown on, so one bad line cannot lose a reply.
 */
export class EventDecoder {
  private tail = "";

  push(chunk: string): ChatEvent[] {
    const lines = (this.tail + chunk).split("\n");
    this.tail = lines.pop() ?? "";
    const events: ChatEvent[] = [];
    for (const line of lines) {
      const event = parseEvent(line);
      if (event) events.push(event);
    }
    return events;
  }
}

function parseEvent(line: string): ChatEvent | null {
  if (!line.trim()) return null;
  try {
    const e = JSON.parse(line) as Record<string, unknown>;
    if (e.t === "text" && typeof e.v === "string") return { t: "text", v: e.v };
    if (
      e.t === "activity" &&
      typeof e.id === "string" &&
      typeof e.tool === "string" &&
      typeof e.label === "string" &&
      (e.state === "start" || e.state === "done" || e.state === "failed")
    ) {
      return e as unknown as ChatEvent;
    }
  } catch {
    // fall through
  }
  return null;
}

interface ToolUseLike {
  id: string;
  name: string;
  input: unknown;
}

/**
 * The confirmation for a tool call that succeeded, rebuilt from what is stored:
 * the tool's input and its result text. Used both live (as the tool finishes)
 * and when a saved conversation is read back, so a reloaded thread shows the
 * same "Added to calendar" line the athlete saw the first time.
 */
export function actionFromToolCall(use: ToolUseLike, result: string): CoachAction | null {
  if (/^Failed\b/.test(result)) return null;
  const input = (use.input ?? {}) as Record<string, unknown>;
  if (use.name === "add_workout") {
    if (typeof input.name !== "string" || typeof input.date !== "string") return null;
    return {
      kind: "workout_added",
      name: input.name,
      date: input.date,
      discipline: typeof input.discipline === "string" ? input.discipline : "run",
    };
  }
  if (use.name === "move_session") {
    const m = result.match(/^Moved "(.+)" from (\d{4}-\d{2}-\d{2})\b.*? to (\d{4}-\d{2}-\d{2})\b/);
    if (!m) return null;
    return { kind: "session_moved", name: m[1], from: m[2], to: m[3] };
  }
  return null;
}
