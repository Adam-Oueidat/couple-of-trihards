import { describe, expect, it } from "vitest";
import { rollingMean } from "./format";

describe("rollingMean", () => {
  it("averages each sample with its neighbours", () => {
    expect(rollingMean([1, 2, 3, 4, 5], 3)).toEqual([1.5, 2, 3, 4, 4.5]);
  });

  it("keeps gaps as gaps and does not average across them into a value", () => {
    expect(rollingMean([4, undefined, 6], 3)).toEqual([4, undefined, 6]);
  });
});
