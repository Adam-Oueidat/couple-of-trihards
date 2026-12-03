import { describe, expect, it } from "vitest";
import { verdictOf } from "./verdict";

describe("verdictOf", () => {
  it("takes the Verdict paragraph when there is one", () => {
    expect(verdictOf("**Verdict** — Solid aerobic ride.\n\nMore detail here.")).toBe(
      "Solid aerobic ride.",
    );
  });

  it("skips a title line that only repeats the activity", () => {
    const text = "Zwift - Foundation, 1 December\n\nA steady endurance ride held in zone 2 throughout.";
    expect(verdictOf(text)).toBe("A steady endurance ride held in zone 2 throughout.");
  });

  it("skips Markdown headings and bold titles", () => {
    expect(verdictOf("## Monday Evening Run\n\nEasy pace, heart rate drifted late.")).toBe(
      "Easy pace, heart rate drifted late.",
    );
    expect(verdictOf("**Monday Evening Run**\n\nEasy pace, heart rate drifted late.")).toBe(
      "Easy pace, heart rate drifted late.",
    );
  });

  it("does not treat a decimal as the end of a sentence", () => {
    expect(verdictOf("Zwift ride 24.7 km\n\nGood session.")).toBe("Good session.");
  });

  it("keeps an opening paragraph that is already a sentence", () => {
    expect(verdictOf("Good session. Keep it up.\n\nDetails.")).toBe("Good session. Keep it up.");
  });

  it("returns nothing when the analysis is only a title", () => {
    expect(verdictOf("Zwift - Foundation, 1 December")).toBe("");
  });
});
