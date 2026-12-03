import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.TURSO_DATABASE_URL = ":memory:";
process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("hex");

vi.mock("./session", () => ({ getSession: async () => ({}) }));

const refreshCalls: string[] = [];
// Runs while a refresh is in flight: stands in for another server instance
// doing its own refresh at the same moment. Throwing makes Strava reject ours.
let duringRefresh: (() => Promise<void>) | null = null;
vi.mock("./strava-auth", () => ({
  tokensNeedRefresh: (expiresAt: number) => expiresAt < Math.floor(Date.now() / 1000) + 300,
  refreshStravaTokens: async (refreshToken: string) => {
    refreshCalls.push(refreshToken);
    await new Promise((r) => setTimeout(r, 30));
    if (duringRefresh) await duringRefresh();
    return {
      access_token: `access-${refreshCalls.length}`,
      refresh_token: `refresh-${refreshCalls.length}`,
      expires_at: Math.floor(Date.now() / 1000) + 6 * 3600,
    };
  },
}));

const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../../packages/db/migrations", import.meta.url),
);

let db: ReturnType<typeof import("@trihards/db").getDb>;

beforeAll(async () => {
  const dbMod = await import("@trihards/db");
  const { sql } = await import("drizzle-orm");
  db = dbMod.getDb();
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const text = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    for (const stmt of text.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean)) {
      await db.run(sql.raw(stmt));
    }
  }
  const { users } = dbMod;
  await db.insert(users).values({ id: "u1", stravaAthleteId: 1 });
  await db.insert(users).values({ id: "u2", stravaAthleteId: 2 });
});

describe("strava token store", () => {
  it("encrypts at rest and reads its own rows back", async () => {
    const { saveStravaTokens, loadStravaTokens } = await import("./strava-tokens");
    const { stravaTokens } = await import("@trihards/db");
    await saveStravaTokens("u1", { accessToken: "a", refreshToken: "r", expiresAt: 9e9 });
    const [raw] = await db.select().from(stravaTokens);
    expect(raw.accessToken.startsWith("enc:v1:")).toBe(true);
    expect(raw.refreshToken.startsWith("enc:v1:")).toBe(true);
    expect(await loadStravaTokens("u1")).toEqual({
      accessToken: "a",
      refreshToken: "r",
      expiresAt: 9e9,
    });
  });

  it("reads a legacy plaintext row as-is", async () => {
    const { loadStravaTokens } = await import("./strava-tokens");
    const { stravaTokens } = await import("@trihards/db");
    await db.insert(stravaTokens).values({
      userId: "u2",
      accessToken: "legacy-a",
      refreshToken: "legacy-r",
      expiresAt: 9e9,
      updatedAt: 0,
    }).onConflictDoUpdate({
      target: stravaTokens.userId,
      set: { accessToken: "legacy-a", refreshToken: "legacy-r", expiresAt: 9e9 },
    });
    expect((await loadStravaTokens("u2"))?.accessToken).toBe("legacy-a");
  });

  it("refreshes an expired token once for concurrent callers", async () => {
    const { saveStravaTokens, getValidAccessToken } = await import("./strava-tokens");
    await saveStravaTokens("u1", { accessToken: "old", refreshToken: "old-r", expiresAt: 0 });
    refreshCalls.length = 0;
    const tokens = await Promise.all(
      Array.from({ length: 5 }, () => getValidAccessToken("u1")),
    );
    expect(refreshCalls).toEqual(["old-r"]);
    expect(new Set(tokens)).toEqual(new Set(["access-1"]));
  });

  it("keeps the other instance's tokens when it saved first (CAS lost)", async () => {
    const { saveStravaTokens, getValidAccessToken, loadStravaTokens } = await import("./strava-tokens");
    await saveStravaTokens("u1", { accessToken: "old", refreshToken: "old-r", expiresAt: 0 });
    refreshCalls.length = 0;
    duringRefresh = async () => {
      await saveStravaTokens("u1", { accessToken: "theirs", refreshToken: "theirs-r", expiresAt: 9e9 });
    };
    try {
      expect(await getValidAccessToken("u1")).toBe("theirs");
    } finally {
      duringRefresh = null;
    }
    expect(await loadStravaTokens("u1")).toEqual({
      accessToken: "theirs",
      refreshToken: "theirs-r",
      expiresAt: 9e9,
    });
  });

  it("uses the winner's token when Strava rejects a refresh token another instance spent", async () => {
    const { saveStravaTokens, getValidAccessToken } = await import("./strava-tokens");
    await saveStravaTokens("u1", { accessToken: "old", refreshToken: "old-r", expiresAt: 0 });
    duringRefresh = async () => {
      await saveStravaTokens("u1", { accessToken: "theirs", refreshToken: "theirs-r", expiresAt: 9e9 });
      throw new Error("Token refresh failed: invalid refresh_token");
    };
    try {
      expect(await getValidAccessToken("u1")).toBe("theirs");
    } finally {
      duringRefresh = null;
    }
  });

  it("still fails when Strava rejects and nobody else refreshed", async () => {
    const { saveStravaTokens, getValidAccessToken } = await import("./strava-tokens");
    await saveStravaTokens("u1", { accessToken: "old", refreshToken: "old-r", expiresAt: 0 });
    duringRefresh = async () => {
      throw new Error("Token refresh failed: invalid refresh_token");
    };
    try {
      await expect(getValidAccessToken("u1")).rejects.toThrow(/invalid refresh_token/);
    } finally {
      duringRefresh = null;
    }
  });
});
