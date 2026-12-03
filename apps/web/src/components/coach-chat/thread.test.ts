import { describe, expect, it } from "vitest";
import {
  type ChatMessage,
  applyActivity,
  fromHistory,
  runningLabel,
  isNearBottom,
  isSameLocalDay,
  plainText,
  prepareRetry,
  settleTurn,
  shouldSubmitOnKey,
  updateMessage,
} from "./thread";

const user = (id: string, content: string, status: ChatMessage["status"] = "sending"): ChatMessage => ({
  id,
  role: "user",
  content,
  status,
});
const reply = (
  id: string,
  content: string,
  replyTo: string,
  status: ChatMessage["status"] = "sending",
): ChatMessage => ({ id, role: "assistant", content, status, replyTo });

describe("settleTurn", () => {
  const thread = [user("u0", "earlier", "done"), user("u1", "How was my week?"), reply("r1", "", "u1")];

  it("keeps whatever streamed when the athlete stops", () => {
    const out = settleTurn(thread, "u1", "r1", "Solid week", "stopped");
    expect(out.find((m) => m.id === "r1")).toMatchObject({ content: "Solid week", status: "done" });
    expect(out.find((m) => m.id === "u1")?.status).toBe("done");
  });

  it("drops the empty placeholder when stopped before any text", () => {
    const out = settleTurn(thread, "u1", "r1", "", "stopped");
    expect(out.map((m) => m.id)).toEqual(["u0", "u1"]);
    expect(out[1].status).toBe("done");
  });

  it("marks the athlete's message as not delivered when nothing came back", () => {
    const out = settleTurn(thread, "u1", "r1", "", "failed");
    expect(out.map((m) => m.id)).toEqual(["u0", "u1"]);
    expect(out[1].status).toBe("failed");
  });

  it("keeps a partial reply and marks it interrupted when the stream dies", () => {
    const out = settleTurn(thread, "u1", "r1", "Solid wee", "failed");
    expect(out.find((m) => m.id === "r1")).toMatchObject({ content: "Solid wee", status: "interrupted" });
    expect(out.find((m) => m.id === "u1")?.status).toBe("done");
  });

  it("leaves untouched messages as the same objects", () => {
    const out = settleTurn(thread, "u1", "r1", "x", "stopped");
    expect(out[0]).toBe(thread[0]);
    expect(updateMessage(thread, "nope", { content: "y" })[1]).toBe(thread[1]);
  });
});

describe("prepareRetry", () => {
  it("resends a failed message and removes it from the thread", () => {
    const thread = [user("u0", "hi", "done"), user("u1", "again", "failed")];
    expect(prepareRetry(thread, "u1")).toEqual({ text: "again", messages: [thread[0]] });
  });

  it("resends the question behind an interrupted reply and removes both", () => {
    const thread = [user("u1", "plan?", "done"), reply("r1", "Mon: ea", "u1", "interrupted")];
    expect(prepareRetry(thread, "r1")).toEqual({ text: "plan?", messages: [] });
  });

  it("does nothing for a delivered message", () => {
    expect(prepareRetry([user("u1", "x", "done")], "u1")).toBeNull();
    expect(prepareRetry([], "u1")).toBeNull();
  });
});

describe("shouldSubmitOnKey", () => {
  it("sends on Enter only", () => {
    expect(shouldSubmitOnKey({ key: "Enter", shiftKey: false, isComposing: false })).toBe(true);
    expect(shouldSubmitOnKey({ key: "Enter", shiftKey: true, isComposing: false })).toBe(false);
    expect(shouldSubmitOnKey({ key: "a", shiftKey: false, isComposing: false })).toBe(false);
  });

  it("never sends while an IME is composing", () => {
    expect(shouldSubmitOnKey({ key: "Enter", shiftKey: false, isComposing: true })).toBe(false);
    expect(shouldSubmitOnKey({ key: "Enter", shiftKey: false, isComposing: false, keyCode: 229 })).toBe(
      false,
    );
  });
});

describe("isNearBottom", () => {
  it("treats the last 80px as the bottom", () => {
    expect(isNearBottom(920, 1500, 500)).toBe(true); // 80 px away
    expect(isNearBottom(919, 1500, 500)).toBe(false);
    expect(isNearBottom(0, 300, 500)).toBe(true); // content shorter than the view
  });
});

describe("isSameLocalDay", () => {
  it("only resumes a thread from today", () => {
    const now = new Date(2026, 11, 3, 15, 0);
    expect(isSameLocalDay(new Date(2026, 11, 3, 6, 0).getTime() / 1000, now)).toBe(true);
    expect(isSameLocalDay(new Date(2026, 11, 2, 23, 59).getTime() / 1000, now)).toBe(false);
    expect(isSameLocalDay(null, now)).toBe(false);
  });
});

describe("plainText", () => {
  it("flattens the markdown the coach writes", () => {
    const md = [
      "## This week",
      "",
      "- **Mon**: easy run",
      "1. Swim `4x100`",
      "",
      "| Day | km |",
      "| --- | ---: |",
      "| Tue | 8 |",
      "",
      "See [the plan](https://example.com).",
    ].join("\n");
    expect(plainText(md)).toBe("This week Mon: easy run Swim 4x100 Day km Tue 8 See the plan.");
  });

  it("copes with half-written markdown", () => {
    expect(plainText("Keep it **eas")).toBe("Keep it eas");
  });
});

describe("applyActivity", () => {
  const start = { t: "activity", id: "t1", tool: "add_workout", state: "start", label: "Adding to your calendar" } as const;
  const action = { kind: "workout_added", name: "Easy swim", date: "2026-12-04", discipline: "swim" } as const;

  it("adds a running line, then settles it in place", () => {
    const running = applyActivity(undefined, start);
    expect(running).toEqual([{ id: "t1", label: "Adding to your calendar", state: "running" }]);
    expect(runningLabel(running)).toBe("Adding to your calendar");

    const done = applyActivity(running, { ...start, state: "done", action });
    expect(done).toEqual([{ id: "t1", label: "Adding to your calendar", state: "done", action }]);
    expect(runningLabel(done)).toBeNull();
  });

  it("keeps a result whose start was never seen", () => {
    expect(applyActivity([], { ...start, state: "failed" })).toEqual([
      { id: "t1", label: "Adding to your calendar", state: "failed" },
    ]);
  });

  it("shows the most recent tool still running", () => {
    const two = applyActivity(applyActivity(undefined, start), {
      ...start,
      id: "t2",
      tool: "move_session",
      label: "Moving the session",
    });
    expect(runningLabel(two)).toBe("Moving the session");
  });
});

describe("fromHistory", () => {
  it("restores what the coach changed as finished activities", () => {
    const action = { kind: "session_moved", name: "Long run", from: "2026-12-05", to: "2026-12-06" } as const;
    const [question, answer] = fromHistory([
      { role: "user", content: "Move my long run" },
      { role: "assistant", content: "Done.", actions: [action] },
    ]);
    expect(question.activities).toBeUndefined();
    expect(answer.activities).toMatchObject([{ state: "done", action }]);
  });
});
