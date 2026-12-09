import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { createLogger } from "./logger";

const log = createLogger("rate-limit");

export interface RateLimitResult {
  success: boolean;
  reset: number;
  limit: number;
  remaining: number;
}

export interface Limiter {
  limit(identifier: string): Promise<RateLimitResult>;
}

type Window = `${number} ${"s" | "m" | "h" | "d"}`;

function makeUpstashLimiter(prefix: string, tokens: number, window: Window): Limiter {
  const url = process.env.UPSTASH_REDIS_REST_URL!;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN!;
  const redis = new Redis({ url, token });
  const rl = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(tokens, window),
    prefix,
    analytics: false,
  });
  return {
    async limit(id) {
      const r = await rl.limit(id);
      return {
        success: r.success,
        reset: r.reset,
        limit: r.limit,
        remaining: r.remaining,
      };
    },
  };
}

// How often the in-memory limiter sweeps buckets whose every hit has aged out.
// Without the sweep, every identifier ever seen (one per client IP for the anon
// limiter) kept a Map entry for the life of the process.
const SWEEP_EVERY_CALLS = 1000;

export function makeInMemoryLimiter(tokens: number, windowMs: number): Limiter {
  const buckets = new Map<string, number[]>();
  let calls = 0;
  function sweep(now: number): void {
    for (const [id, hits] of buckets) {
      // Hits are appended in time order, so the newest is last.
      if (hits.length === 0 || now - hits[hits.length - 1] >= windowMs) {
        buckets.delete(id);
      }
    }
  }
  return {
    async limit(id) {
      const now = Date.now();
      if (++calls % SWEEP_EVERY_CALLS === 0) sweep(now);
      const prev = buckets.get(id) ?? [];
      const live = prev.filter((t) => now - t < windowMs);
      if (live.length >= tokens) {
        buckets.set(id, live);
        return {
          success: false,
          reset: live[0] + windowMs,
          limit: tokens,
          remaining: 0,
        };
      }
      live.push(now);
      buckets.set(id, live);
      return {
        success: true,
        reset: now + windowMs,
        limit: tokens,
        remaining: tokens - live.length,
      };
    },
  };
}

let warnedInMemoryInProduction = false;

/**
 * Loud, once per process: production without Upstash falls back to per-process
 * counters, so every replica (and every restart) grants its own full budget.
 * Deliberately a warning and not a throw — refusing to start would take the
 * whole site down over a degraded rate limit.
 */
function warnInMemoryInProduction(): void {
  if (warnedInMemoryInProduction || process.env.NODE_ENV !== "production") return;
  warnedInMemoryInProduction = true;
  log.error(
    "WARNING: UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are not set in production. " +
      "Falling back to an in-memory limiter: limits are per process and reset on restart, " +
      "so they are NOT enforced across replicas. Set the Upstash env vars.",
  );
}

/** Test hook: lets a test observe the one-time warning again. */
export function resetRateLimitWarningForTests(): void {
  warnedInMemoryInProduction = false;
}

function makeLimiter(
  prefix: string,
  tokens: number,
  windowMs: number,
  upstashWindow: Window,
): Limiter {
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    return makeUpstashLimiter(prefix, tokens, upstashWindow);
  }
  warnInMemoryInProduction();
  return makeInMemoryLimiter(tokens, windowMs);
}

export { makeLimiter as makeLimiterForTests };

let _chat: Limiter | null = null;
let _analyze: Limiter | null = null;
let _default: Limiter | null = null;
let _anon: Limiter | null = null;
let _sync: Limiter | null = null;

export function chatLimiter(): Limiter {
  return (_chat ??= makeLimiter("rl:chat", 20, 60 * 60 * 1000, "1 h"));
}

export function analyzeLimiter(): Limiter {
  return (_analyze ??= makeLimiter("rl:analyze", 30, 60 * 60 * 1000, "1 h"));
}

export function defaultLimiter(): Limiter {
  return (_default ??= makeLimiter("rl:default", 300, 60 * 1000, "1 m"));
}

let _learn: Limiter | null = null;

/**
 * The model call that reads something the athlete wrote into the coach's
 * standing notes. It rides on cheap routes (saving an activity note), so it
 * has its own hourly budget: past it the save still succeeds and the learning
 * is skipped.
 */
export function learnLimiter(): Limiter {
  return (_learn ??= makeLimiter("rl:learn", 20, 60 * 60 * 1000, "1 h"));
}

export function anonLimiter(): Limiter {
  return (_anon ??= makeLimiter("rl:anon", 10, 60 * 1000, "1 m"));
}

/**
 * The dashboard's manual Sync: each call is a multi-page Strava walk against a
 * 100-reads/15-min budget shared by the whole app, so it gets its own tight
 * per-user budget rather than the generous default one.
 */
export function syncLimiter(): Limiter {
  return (_sync ??= makeLimiter("rl:sync", 10, 15 * 60 * 1000, "15 m"));
}

let _stravaRead: Limiter | null = null;

/**
 * Opening an activity that is not cached costs two Strava reads (detail and
 * streams) from the same app-wide budget, so those opens get a per-user budget
 * of their own: 15 in 15 minutes is 30 reads, a share of the 100 that leaves
 * room for everyone else. Cached opens are not counted.
 */
export function stravaReadLimiter(): Limiter {
  return (_stravaRead ??= makeLimiter("rl:strava-read", 15, 15 * 60 * 1000, "15 m"));
}

let _calendarFeed: Limiter | null = null;

/**
 * The public calendar feed, per client IP, checked before the token is looked
 * up so unknown links cost nothing past the budget. Looser than anonLimiter:
 * Google and Outlook fetch subscriptions for many people from shared servers,
 * and each fetch is one request.
 */
export function calendarFeedLimiter(): Limiter {
  return (_calendarFeed ??= makeLimiter("rl:calendar-feed", 120, 60 * 1000, "1 m"));
}
