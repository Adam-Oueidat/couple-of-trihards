import { afterEach, describe, expect, it, vi } from "vitest";
import {
  makeInMemoryLimiter,
  makeLimiterForTests,
  resetRateLimitWarningForTests,
} from "../src/rate-limit";

describe("in-memory limiter", () => {
  it("allows requests up to the token count, then rejects", async () => {
    const lim = makeInMemoryLimiter(3, 60_000);
    expect((await lim.limit("a")).success).toBe(true);
    expect((await lim.limit("a")).success).toBe(true);
    expect((await lim.limit("a")).success).toBe(true);
    expect((await lim.limit("a")).success).toBe(false);
  });

  it("scopes counters per identifier", async () => {
    const lim = makeInMemoryLimiter(1, 60_000);
    expect((await lim.limit("alice")).success).toBe(true);
    expect((await lim.limit("alice")).success).toBe(false);
    expect((await lim.limit("bob")).success).toBe(true);
  });

  it("resets after the window expires", async () => {
    const lim = makeInMemoryLimiter(1, 10);
    expect((await lim.limit("x")).success).toBe(true);
    expect((await lim.limit("x")).success).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect((await lim.limit("x")).success).toBe(true);
  });
});

describe("in-memory limiter eviction", () => {
  afterEach(() => vi.useRealTimers());

  it("still enforces limits after a sweep drops expired buckets", async () => {
    vi.useFakeTimers();
    const lim = makeInMemoryLimiter(1, 1_000);
    expect((await lim.limit("keep")).success).toBe(true);
    // 999 one-shot identifiers, then let them all age out.
    for (let i = 0; i < 998; i++) await lim.limit(`ip-${i}`);
    vi.advanceTimersByTime(2_000);
    // Call 1000 triggers the sweep; "fresh" is new and allowed.
    expect((await lim.limit("fresh")).success).toBe(true);
    expect((await lim.limit("fresh")).success).toBe(false);
    // "keep" aged out with the rest, so it gets a new window.
    expect((await lim.limit("keep")).success).toBe(true);
  });
});

describe("production without Upstash", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    resetRateLimitWarningForTests();
    vi.restoreAllMocks();
  });

  it("warns once, loudly, and falls back instead of throwing", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = makeLimiterForTests("t:a", 1, 60_000, "1 m");
    makeLimiterForTests("t:b", 1, 60_000, "1 m");
    expect((await a.limit("x")).success).toBe(true);
    const warnings = err.mock.calls.filter((c) => String(c[0]).includes("UPSTASH"));
    expect(warnings).toHaveLength(1);
  });

  it("stays quiet outside production", () => {
    process.env.NODE_ENV = "test";
    delete process.env.UPSTASH_REDIS_REST_URL;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    makeLimiterForTests("t:c", 1, 60_000, "1 m");
    expect(err).not.toHaveBeenCalled();
  });
});
