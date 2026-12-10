import { describe, expect, it } from "vitest";
import type { PlannedSession } from "@trihards/core";
import type { CustomWorkout } from "@trihards/db";
import { buildCalendarFeed, escapeText, foldLine } from "./ics";
import { feedPath, tokenFromFileName } from "./calendar-feed";

const NOW = new Date("2026-12-09T08:30:00.000Z");
const URL = "https://trilog.example/dashboard/calendar";

function session(overrides: Partial<PlannedSession> = {}): PlannedSession {
  return {
    id: "abc123",
    date: "2026-12-14",
    originalDate: "2026-12-14",
    name: "Long run",
    type: "long",
    km: 18,
    discipline: "run",
    ...overrides,
  };
}

function workout(overrides: Partial<CustomWorkout> = {}): CustomWorkout {
  return {
    id: "w1",
    userId: "u1",
    date: "2026-12-15",
    discipline: "swim",
    name: "Pool drills",
    distanceKm: null,
    durationMin: 45,
    notes: null,
    addedBy: "athlete",
    createdAt: 0,
    ...overrides,
  };
}

/** Unfolds and splits a feed back into logical content lines. */
function lines(ics: string): string[] {
  return ics.replace(/\r\n /g, "").split("\r\n").filter(Boolean);
}

describe("buildCalendarFeed", () => {
  it("writes a valid calendar wrapper with CRLF line endings", () => {
    const ics = buildCalendarFeed({ sessions: [], workouts: [], calendarUrl: URL, uidScope: "u1scope", now: NOW });
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/\n/);
  });

  it("makes each session an all-day event keyed by its stable id", () => {
    const out = lines(buildCalendarFeed({ sessions: [session()], workouts: [], calendarUrl: URL, uidScope: "u1scope", now: NOW }));
    expect(out).toContain("UID:session-abc123.u1scope@trilog");
    expect(out).toContain("DTSTART;VALUE=DATE:20261214");
    expect(out).toContain("DTEND;VALUE=DATE:20261215");
    expect(out).toContain("DTSTAMP:20261209T083000Z");
    expect(out).toContain("SUMMARY:Run: Long run (18 km)");
    expect(out).toContain(`URL:${URL}`);
  });

  it("keeps the UID when a session is moved, so it moves instead of duplicating", () => {
    const moved = session({ date: "2026-12-16", movedFrom: "2026-12-14", moveReason: "Work trip" });
    const out = lines(buildCalendarFeed({ sessions: [moved], workouts: [], calendarUrl: URL, uidScope: "u1scope", now: NOW }));
    expect(out).toContain("UID:session-abc123.u1scope@trilog");
    expect(out).toContain("DTSTART;VALUE=DATE:20261216");
    expect(out.find((l) => l.startsWith("DESCRIPTION:"))).toContain("Moved from 2026-12-14: Work trip");
  });

  it("leaves hidden sessions out and marks skipped ones", () => {
    const out = lines(
      buildCalendarFeed({
        sessions: [
          session({ id: "gone", hidden: true }),
          session({ id: "skip", skipped: true, skipReason: "Sick" }),
        ],
        workouts: [],
        calendarUrl: URL,
        uidScope: "u1scope",
        now: NOW,
      }),
    );
    expect(out).not.toContain("UID:session-gone.u1scope@trilog");
    expect(out).toContain("SUMMARY:Skipped: Run: Long run (18 km)");
    expect(out.find((l) => l.startsWith("DESCRIPTION:"))).toContain("Skipped: Sick");
  });

  it("gives two athletes on the same plan different UIDs", () => {
    const uid = (uidScope: string) =>
      lines(buildCalendarFeed({ sessions: [session()], workouts: [], calendarUrl: URL, uidScope, now: NOW })).find(
        (l) => l.startsWith("UID:"),
      );
    expect(uid("athlete-a")).not.toBe(uid("athlete-b"));
  });

  it("includes custom workouts", () => {
    const out = lines(buildCalendarFeed({ sessions: [], workouts: [workout()], calendarUrl: URL, uidScope: "u1scope", now: NOW }));
    expect(out).toContain("UID:workout-w1.u1scope@trilog");
    expect(out).toContain("SUMMARY:Swim: Pool drills (45 min)");
    expect(out).toContain("DTSTART;VALUE=DATE:20261215");
  });

  it("escapes text the athlete or the plan wrote", () => {
    const out = lines(
      buildCalendarFeed({
        sessions: [session({ name: "Tempo; 3x10, hard", notes: "line one\nline two" })],
        workouts: [],
        calendarUrl: URL,
        uidScope: "u1scope",
        now: NOW,
      }),
    );
    expect(out).toContain("SUMMARY:Run: Tempo\\; 3x10\\, hard (18 km)");
    expect(out.find((l) => l.startsWith("DESCRIPTION:"))).toContain("line one\\nline two");
  });

  it("rolls a session on the last day of a month into the next month", () => {
    const out = lines(
      buildCalendarFeed({ sessions: [session({ date: "2026-12-31" })], workouts: [], calendarUrl: URL, uidScope: "u1scope", now: NOW }),
    );
    expect(out).toContain("DTEND;VALUE=DATE:20270101");
  });
});

describe("escapeText", () => {
  it("escapes backslashes first", () => {
    expect(escapeText("a\\b;c")).toBe("a\\\\b\\;c");
  });
});

describe("foldLine", () => {
  it("leaves short lines alone", () => {
    expect(foldLine("SUMMARY:short")).toBe("SUMMARY:short");
  });

  it("folds at 75 octets without splitting multi-byte characters", () => {
    const line = `DESCRIPTION:${"é".repeat(100)}`;
    const folded = foldLine(line);
    const enc = new TextEncoder();
    for (const part of folded.split("\r\n")) expect(enc.encode(part).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(line);
  });
});

describe("feed tokens in the URL", () => {
  const token = "A".repeat(43);

  it("round-trips through the feed path", () => {
    const file = feedPath(token).split("/").pop()!;
    expect(tokenFromFileName(file)).toBe(token);
  });

  it("rejects anything that is not a token", () => {
    expect(tokenFromFileName("short.ics")).toBeNull();
    expect(tokenFromFileName(`${token}x.ics`)).toBeNull();
    expect(tokenFromFileName(`${"A".repeat(42)}/.ics`)).toBeNull();
  });
});
