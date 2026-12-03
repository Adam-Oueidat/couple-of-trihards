import { describe, expect, it } from "vitest";
import { coachSuggestions, shortName, type CoachSuggestionInput } from "./coach-suggestions";

const TODAY = "2026-06-01";

function input(over: Partial<CoachSuggestionInput> = {}): CoachSuggestionInput {
  return { today: TODAY, plan: null, tsb: null, latestActivity: null, ...over };
}

function expectWellFormed(qs: string[]) {
  expect(qs).toHaveLength(3);
  expect(new Set(qs).size).toBe(3);
  for (const q of qs) {
    expect(q.length).toBeLessThan(60);
    expect(q.endsWith("?")).toBe(true);
    expect(q[0]).toBe(q[0].toUpperCase());
  }
}

describe("coachSuggestions", () => {
  it("asks about a first plan when the athlete has none", () => {
    const qs = coachSuggestions(input());
    expect(qs[0]).toBe("What should a first training plan look like for me?");
    expectWellFormed(qs);
  });

  it("asks about tapering when the race is within three weeks", () => {
    const qs = coachSuggestions(input({ plan: { raceName: "Ironman Nice", raceDate: "2026-06-15" } }));
    expect(qs[0]).toBe("How should I taper for Ironman Nice?");
    expectWellFormed(qs);
  });

  it("counts race day itself as taper time", () => {
    const qs = coachSuggestions(input({ plan: { raceName: "Ironman Nice", raceDate: TODAY } }));
    expect(qs[0]).toBe("How should I taper for Ironman Nice?");
  });

  it("asks whether the athlete is on track when the race is further out", () => {
    const qs = coachSuggestions(input({ plan: { raceName: "Ironman Nice", raceDate: "2026-09-01" } }));
    expect(qs[0]).toBe("Am I on track for Ironman Nice?");
  });

  it("falls back to generic plan wording when the race has no name", () => {
    expect(coachSuggestions(input({ plan: { raceName: " ", raceDate: "2026-06-10" } }))[0]).toBe(
      "How should I taper for my race?",
    );
    expect(coachSuggestions(input({ plan: { raceName: "", raceDate: "2026-09-01" } }))[0]).toBe(
      "Am I on track with my plan?",
    );
  });

  it("treats an unreadable race date as an ongoing plan", () => {
    const qs = coachSuggestions(input({ plan: { raceName: "Ironman Nice", raceDate: "" } }));
    expect(qs[0]).toBe("Am I on track for Ironman Nice?");
  });

  it("asks what comes next once the plan's race has passed", () => {
    const qs = coachSuggestions(input({ plan: { raceName: "Ironman Nice", raceDate: "2026-05-20" } }));
    expect(qs[0]).toBe("My plan is finished. What should come next?");
    expectWellFormed(qs);
  });

  it("asks about overreaching when form is very negative", () => {
    const qs = coachSuggestions(input({ tsb: -30 }));
    expect(qs).toContain("Am I overreaching right now?");
  });

  it("asks about pushing harder when form is very positive", () => {
    const qs = coachSuggestions(input({ tsb: 20 }));
    expect(qs).toContain("I feel fresh. Should I push harder this week?");
  });

  it("says nothing about form when it is unremarkable", () => {
    const qs = coachSuggestions(input({ tsb: 0 }));
    expect(qs.some((q) => /overreaching|fresh/i.test(q))).toBe(false);
  });

  it("asks about the latest activity, truncating long names", () => {
    expect(coachSuggestions(input({ latestActivity: { name: "Morning Run" } }))).toContain(
      "How did my Morning Run go?",
    );
    const long = coachSuggestions(
      input({ latestActivity: { name: "Very long brick session with a hilly ride and a run off the bike" } }),
    );
    expect(long[1]).toBe("How did my Very long brick session wit… go?");
    expectWellFormed(long);
  });

  it("fills with general questions when there are no signals beyond the plan", () => {
    const qs = coachSuggestions(input({ plan: { raceName: "Ironman Nice", raceDate: "2026-09-01" } }));
    expect(qs.slice(1)).toEqual(["What should I focus on this week?", "How is my training load trending?"]);
  });

  it("puts the most specific signals first and stops at three", () => {
    const qs = coachSuggestions(
      input({
        plan: { raceName: "Ironman Nice", raceDate: "2026-06-10" },
        tsb: -40,
        latestActivity: { name: "Long ride" },
      }),
    );
    expect(qs).toEqual([
      "How should I taper for Ironman Nice?",
      "Am I overreaching right now?",
      "How did my Long ride go?",
    ]);
  });
});

describe("shortName", () => {
  it("keeps short names and collapses whitespace", () => {
    expect(shortName("  Ironman   Nice ")).toBe("Ironman Nice");
  });

  it("cuts long names to 28 characters with an ellipsis", () => {
    const out = shortName("a".repeat(40));
    expect(out).toHaveLength(28);
    expect(out.endsWith("…")).toBe(true);
  });
});
