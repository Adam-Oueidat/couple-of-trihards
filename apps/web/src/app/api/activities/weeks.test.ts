import { describe, expect, it } from "vitest";
import { MAX_WEEKS, parseWeeks } from "./weeks";

describe("parseWeeks", () => {
  it("defaults to 12 when absent", () => {
    expect(parseWeeks(null)).toBe(12);
  });

  it("accepts integers in range", () => {
    expect(parseWeeks("1")).toBe(1);
    expect(parseWeeks("12")).toBe(12);
    expect(parseWeeks(String(MAX_WEEKS))).toBe(MAX_WEEKS);
  });

  it("rejects NaN, fractions, negatives, zero and out-of-range values", () => {
    for (const raw of ["", "abc", "NaN", "1.5", "-3", "0", "53", "1e3", "12abc"]) {
      expect(parseWeeks(raw)).toBeNull();
    }
  });
});
