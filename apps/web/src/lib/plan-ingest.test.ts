import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.ANTHROPIC_API_KEY = "test";

const PLAN = {
  name: "10k plan",
  source: "Coach",
  discipline: "run",
  startDate: "2026-10-05",
  raceDate: "2026-10-11",
  raceName: "City 10k",
  sessions: [
    { date: "2026-10-05", name: "Easy run", type: "easy", km: 6, discipline: "run", durationMin: 0, notes: "" },
    { date: "2026-10-11", name: "City 10k", type: "race", km: 10, discipline: "run", durationMin: 0, notes: "" },
  ],
};

let stopReason = "end_turn";
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = {
      messages: {
        stream: () => ({
          finalMessage: async () => ({
            stop_reason: stopReason,
            content: [{ type: "text", text: JSON.stringify(PLAN) }],
            usage: { input_tokens: 1, output_tokens: 1 },
          }),
        }),
      },
    };
  },
}));

const { parsePlanDocument, PlanIngestError } = await import("./plan-ingest");
const parse = () => parsePlanDocument({ data: Buffer.from("a plan"), mediaType: "text/plain" });

beforeEach(() => {
  stopReason = "end_turn";
});

describe("parsePlanDocument", () => {
  it("returns the plan from a finished response", async () => {
    expect((await parse()).sessions).toHaveLength(2);
  });

  // The JSON here parses fine: only the stop reason says it can't be trusted.
  it.each(["schema_enforcement_failed", "refusal", "max_tokens"])(
    "never reads a plan out of a response that stopped with %s",
    async (reason) => {
      stopReason = reason;
      await expect(parse()).rejects.toBeInstanceOf(PlanIngestError);
    },
  );
});
