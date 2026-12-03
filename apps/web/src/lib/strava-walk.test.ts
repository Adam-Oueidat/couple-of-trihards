import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StravaIdentity } from "./strava";

// Bounds on one activities walk: a hard page cap, one token lookup per walk,
// a timeout on every request, and one refresh per athlete however many
// callers ask for it.

process.env.TURSO_DATABASE_URL = ":memory:";

const tokenCalls = { n: 0 };
vi.mock("./strava-tokens", () => ({
  getValidAccessToken: async (userId: string) => {
    tokenCalls.n++;
    return `token-${userId}`;
  },
}));

const IDENTITY: StravaIdentity = { userId: "u1", stravaAthleteId: 9 };

function fullPage(page: number) {
  return Array.from({ length: 100 }, (_, i) => ({
    id: page * 1000 + i,
    name: "x",
    sport_type: "Run",
    type: "Run",
    start_date: new Date(Date.UTC(2026, 0, 1) + (page * 1000 + i) * 60_000).toISOString(),
    start_date_local: new Date(Date.UTC(2026, 0, 1)).toISOString(),
    distance: 1,
    moving_time: 1,
  }));
}

const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../../packages/db/migrations", import.meta.url),
);

let db: ReturnType<typeof import("@trihards/db").getDb>;
let stravaCache: typeof import("@trihards/db").stravaCache;

beforeAll(async () => {
  const dbMod = await import("@trihards/db");
  const { sql } = await import("drizzle-orm");
  db = dbMod.getDb();
  stravaCache = dbMod.stravaCache;
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const text = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    for (const stmt of text.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean)) {
      await db.run(sql.raw(stmt));
    }
  }
});

beforeEach(async () => {
  vi.unstubAllGlobals();
  tokenCalls.n = 0;
  const { eq } = await import("drizzle-orm");
  await db.delete(stravaCache).where(eq(stravaCache.athleteId, IDENTITY.stravaAthleteId));
});

describe("activities walk bounds", () => {
  it("stops at the page cap when Strava never returns a short page", async () => {
    const pages: number[] = [];
    const signals: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      const page = Number(new URL(url.toString()).searchParams.get("page"));
      pages.push(page);
      signals.push(init?.signal);
      return new Response(JSON.stringify(fullPage(page)), { status: 200 });
    });
    const { getRecentActivities } = await import("./strava");

    const activities = await getRecentActivities(IDENTITY, 52);

    expect(Math.max(...pages)).toBe(20);
    expect(pages).toHaveLength(20);
    expect(activities).toHaveLength(2000);
    // One token lookup for the whole walk, not one per page.
    expect(tokenCalls.n).toBe(1);
    // Every request carries a timeout signal.
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it("refuses a non-finite window instead of walking all history", async () => {
    vi.stubGlobal("fetch", async () => new Response("[]", { status: 200 }));
    const { refreshActivitiesCache } = await import("./strava");
    await expect(refreshActivitiesCache(IDENTITY, Number.NaN)).rejects.toThrow(/invalid/);
  });
});

describe("refreshActivitiesDeduped", () => {
  it("joins an in-flight refresh instead of starting a second walk", async () => {
    let requests = 0;
    vi.stubGlobal("fetch", async () => {
      requests++;
      await new Promise((r) => setTimeout(r, 30));
      return new Response("[]", { status: 200 });
    });
    const { refreshActivitiesDeduped } = await import("./strava");

    await Promise.all([
      refreshActivitiesDeduped(IDENTITY, 52),
      refreshActivitiesDeduped(IDENTITY, 52),
      refreshActivitiesDeduped(IDENTITY, 52),
    ]);

    // One window of four pages, not three.
    expect(requests).toBe(4);
  });

  it("rejects to the caller when the refresh fails", async () => {
    vi.stubGlobal("fetch", async () => new Response("nope", { status: 401 }));
    const { refreshActivitiesDeduped } = await import("./strava");
    await expect(refreshActivitiesDeduped(IDENTITY, 52)).rejects.toThrow(/401/);
  });
});

describe("per-activity cache", () => {
  it("stays bounded however many activities are opened", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200 }));
    const { apiCacheSize, getActivityDetail } = await import("./strava");
    for (let id = 1; id <= 600; id++) await getActivityDetail(IDENTITY, id);
    expect(apiCacheSize()).toBeLessThanOrEqual(500);
  });
});
