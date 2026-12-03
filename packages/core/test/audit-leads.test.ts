import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "../src/logger";
import { parsePlanRequest } from "../src/plan-agent";
import { parseRawTrainingPlan } from "../src/plan-schema";

describe("parsePlanRequest start date", () => {
  it("refuses a plan that starts more than a year out", () => {
    expect(() => parsePlanRequest({ prompt: "Ironman", startDate: "9999-01-01" }, "2026-12-03")).toThrow(
      /within a year/,
    );
    expect(parsePlanRequest({ prompt: "Ironman", startDate: "2027-06-01" }, "2026-12-03").startDate).toBe(
      "2027-06-01",
    );
  });
});

describe("plan schema dates", () => {
  it("refuses a session dated outside 2000-2100", () => {
    const plan = {
      name: "Plan",
      sessions: [{ date: "9999-01-01", name: "Run", type: "easy", discipline: "run", km: 5 }],
    };
    expect(() => parseRawTrainingPlan(plan)).toThrow();
  });
});

describe("logger context", () => {
  afterEach(() => vi.restoreAllMocks());

  it("quotes a value carrying a line break, so it cannot start a new log line", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createLogger("t").warn("rejected", { redirect: "x\n2026-12-03T00:00:00.000Z WARN  [admin] revoked" });
    const line = warn.mock.calls[0][0] as string;
    expect(line).not.toContain("\n");
    expect(line).toContain('redirect="x\\n2026');
  });

  it("leaves a plain value bare", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    createLogger("t").info("ok", { userId: "abc-123", n: 4 });
    expect(log.mock.calls[0][0]).toMatch(/userId=abc-123 n=4$/);
  });
});
