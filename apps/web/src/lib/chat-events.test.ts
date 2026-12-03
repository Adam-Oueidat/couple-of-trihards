import { describe, expect, it } from "vitest";
import {
  actionFromToolCall,
  activityLabel,
  encodeEvent,
  EventDecoder,
  type ChatEvent,
} from "./chat-events";

describe("EventDecoder", () => {
  it("reassembles events split across chunks", () => {
    const events: ChatEvent[] = [
      { t: "text", v: "Hello " },
      { t: "activity", id: "tu_1", tool: "add_workout", state: "start", label: "Adding to your calendar" },
      { t: "text", v: "line one\nline two" },
    ];
    const wire = events.map(encodeEvent).join("");
    const decoder = new EventDecoder();
    const out: ChatEvent[] = [];
    for (let i = 0; i < wire.length; i += 7) out.push(...decoder.push(wire.slice(i, i + 7)));
    expect(out).toEqual(events);
  });

  it("skips lines that are not events", () => {
    const decoder = new EventDecoder();
    expect(decoder.push('not json\n{"t":"nope"}\n\n{"t":"text","v":"ok"}\n')).toEqual([
      { t: "text", v: "ok" },
    ]);
  });

  it("holds an unfinished line until its newline arrives", () => {
    const decoder = new EventDecoder();
    expect(decoder.push('{"t":"text","v":"a"}')).toEqual([]);
    expect(decoder.push("\n")).toEqual([{ t: "text", v: "a" }]);
  });
});

describe("activityLabel", () => {
  it("names the tools worth showing and stays silent for the date lookup", () => {
    expect(activityLabel("add_workout")).toBe("Adding to your calendar");
    expect(activityLabel("get_current_datetime")).toBeNull();
    expect(activityLabel("something_else")).toBeNull();
  });
});

describe("actionFromToolCall", () => {
  it("confirms an added workout from the tool input", () => {
    expect(
      actionFromToolCall(
        { id: "1", name: "add_workout", input: { name: "Easy swim", date: "2026-12-04", discipline: "swim" } },
        "Added to calendar: Easy swim (swim) on 2026-12-04 (Friday), 1 day(s) from today (2026-12-03)",
      ),
    ).toEqual({ kind: "workout_added", name: "Easy swim", date: "2026-12-04", discipline: "swim" });
  });

  it("confirms a moved session from the result text", () => {
    expect(
      actionFromToolCall(
        { id: "1", name: "move_session", input: { session_id: "s1", new_date: "2026-12-02" } },
        'Moved "Tempo run" from 2026-12-01 (Tuesday) to 2026-12-02 (Wednesday). It will re-grade against that day\'s activity.',
      ),
    ).toEqual({ kind: "session_moved", name: "Tempo run", from: "2026-12-01", to: "2026-12-02" });
  });

  it("confirms nothing for a failed call or a read-only tool", () => {
    expect(
      actionFromToolCall(
        { id: "1", name: "add_workout", input: { name: "x", date: "2026-12-04" } },
        "Failed to add workout: bad date",
      ),
    ).toBeNull();
    expect(actionFromToolCall({ id: "1", name: "analyze_training_blocks", input: {} }, "…")).toBeNull();
  });
});
