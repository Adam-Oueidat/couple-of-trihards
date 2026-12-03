import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.TURSO_DATABASE_URL = ":memory:";

// Nothing is generated in these tests: the background run is never started,
// and Strava is never called.
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("./strava", async (orig) => ({
  ...(await orig<typeof import("./strava")>()),
  getRecentActivities: vi.fn(async () => []),
}));

const MIGRATIONS_DIR = fileURLToPath(new URL("../../../../packages/db/migrations", import.meta.url));

let schema: typeof import("@trihards/db");
let drafts: typeof import("./plan-drafts");
let adjustments: typeof import("./plan-adjustments");
let UserFacingError: typeof import("./user-facing-error").UserFacingError;
let nextAthlete = 9800;

beforeAll(async () => {
  schema = await import("@trihards/db");
  const { sql } = await import("drizzle-orm");
  const db = schema.getDb();
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const text = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    for (const stmt of text.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)) {
      await db.run(sql.raw(stmt));
    }
  }
  drafts = await import("./plan-drafts");
  adjustments = await import("./plan-adjustments");
  ({ UserFacingError } = await import("./user-facing-error"));
});

async function newIdentity() {
  const [u] = await schema
    .getDb()
    .insert(schema.users)
    .values({ stravaAthleteId: nextAthlete++ })
    .returning({ id: schema.users.id });
  // Only userId is read on the paths under test; Strava is mocked.
  return { userId: u.id } as unknown as import("./strava").StravaIdentity;
}

function day(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

const PLAN = {
  name: "Test plan",
  source: "Coach",
  discipline: "run",
  startDate: day(-7),
  raceDate: day(60),
  raceName: "",
  sessions: [
    { date: day(-3), name: "Easy run", type: "easy", km: 8 },
    { date: day(5), name: "Long run", type: "long", km: 16 },
  ],
};

const REQUEST = { prompt: "Get me ready for a half", startDate: day(1) };

async function readyDraft(userId: string, extra: Record<string, unknown> = {}) {
  const [row] = await schema
    .getDb()
    .insert(schema.planDrafts)
    .values({
      id: crypto.randomUUID(),
      userId,
      status: "ready",
      input: REQUEST,
      result: { plan: PLAN, stats: { weeks: [] } },
      ...extra,
    })
    .returning();
  return row;
}

async function rows<T extends "planDrafts" | "trainingPlans" | "planAdjustments">(table: T, userId: string) {
  const { eq } = await import("drizzle-orm");
  const t = schema[table];
  return schema.getDb().select().from(t).where(eq(t.userId, userId));
}

describe("saving a draft", () => {
  it("inserts one plan when Save is sent twice at once", async () => {
    const identity = await newIdentity();
    const draft = await readyDraft(identity.userId);

    const results = await Promise.allSettled([
      drafts.saveDraft(identity.userId, draft.id),
      drafts.saveDraft(identity.userId, draft.id),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(UserFacingError);
    const plans = await rows("trainingPlans", identity.userId);
    expect(plans).toHaveLength(1);
    // The guarded insert binds values through the columns, so the sessions
    // are stored as JSON once and read back as the array (not a string).
    expect(plans[0].sessions).toEqual(PLAN.sessions);
    expect((results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ sessionCount: number }>).value.sessionCount).toBe(2);
    const [saved] = await rows("planDrafts", identity.userId);
    expect(saved.status).toBe("saved");
  });

  it("discards the earlier versions along with it", async () => {
    const identity = await newIdentity();
    const parent = await readyDraft(identity.userId);
    const child = await readyDraft(identity.userId, { parentId: parent.id, feedback: "more running", revision: 1 });

    await drafts.saveDraft(identity.userId, child.id);

    const byId = new Map((await rows("planDrafts", identity.userId)).map((r) => [r.id, r.status]));
    expect(byId.get(child.id)).toBe("saved");
    expect(byId.get(parent.id)).toBe("discarded");
  });
});

describe("starting and revising drafts", () => {
  it("starts one generation when two requests land together", async () => {
    const identity = await newIdentity();
    const [a, b] = await Promise.all([
      drafts.startDraft(identity, REQUEST as never),
      drafts.startDraft(identity, REQUEST as never),
    ]);
    expect(a.id).toBe(b.id);
    const pending = (await rows("planDrafts", identity.userId)).filter((r) => r.status === "pending");
    expect(pending).toHaveLength(1);
  });

  it("starts one revision when Revise is sent twice from the same version", async () => {
    const identity = await newIdentity();
    const parent = await readyDraft(identity.userId);

    const [a, b] = await Promise.all([
      drafts.reviseDraft(identity, parent.id, "more swimming", false),
      drafts.reviseDraft(identity, parent.id, "more swimming", false),
    ]);
    expect(a.id).toBe(b.id);
    const children = (await rows("planDrafts", identity.userId)).filter((r) => r.parentId === parent.id);
    expect(children).toHaveLength(1);
  });

  it("refuses a different revision while one is still being written", async () => {
    const identity = await newIdentity();
    const parent = await readyDraft(identity.userId);
    await drafts.reviseDraft(identity, parent.id, "more swimming", false);
    await expect(drafts.reviseDraft(identity, parent.id, "less cycling", false)).rejects.toBeInstanceOf(UserFacingError);
  });

  it("reports a generation lost to a restart as interrupted", async () => {
    const identity = await newIdentity();
    const { eq } = await import("drizzle-orm");
    const db = schema.getDb();
    const started = await drafts.startDraft(identity, REQUEST as never);
    // Lost to a restart: nothing has touched it for an hour.
    await db
      .update(schema.planDrafts)
      .set({ updatedAt: Math.floor(Date.now() / 1000) - 3600 })
      .where(eq(schema.planDrafts.id, started.id));
    const open = await drafts.getOpenDraft(identity.userId);
    expect(open?.status).toBe("failed");
    expect(open?.error).toBe("Building the plan was interrupted. Try again.");
  });
});

describe("applying an adjustment", () => {
  it("applies once when Apply is sent twice at once", async () => {
    const identity = await newIdentity();
    const db = schema.getDb();
    const [plan] = await db
      .insert(schema.trainingPlans)
      .values({ id: crypto.randomUUID(), userId: identity.userId, ...PLAN, discipline: "run" } as never)
      .returning();
    const proposal = {
      message: "Adding a short shakeout.",
      changes: [
        {
          action: "add",
          sessionId: "",
          date: day(10),
          name: "Shakeout",
          discipline: "run",
          type: "easy",
          km: 4,
          durationMin: 25,
          notes: "",
          why: "Loosen up",
        },
      ],
    };
    const [adjustment] = await db
      .insert(schema.planAdjustments)
      .values({
        id: crypto.randomUUID(),
        userId: identity.userId,
        planId: plan.id,
        status: "ready",
        request: "Add a shakeout",
        result: { message: proposal.message, proposal, checked: { changes: [], kept: [], rejected: 0 } },
      })
      .returning();

    const results = await Promise.allSettled([
      adjustments.applyAdjustmentById(identity, adjustment.id),
      adjustments.applyAdjustmentById(identity, adjustment.id),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [after] = await rows("trainingPlans", identity.userId);
    expect(after.sessions.filter((s) => s.name === "Shakeout")).toHaveLength(1);
    const [stored] = await rows("planAdjustments", identity.userId);
    expect(stored.status).toBe("applied");
    expect((stored.result as { previous?: unknown }).previous).toBeTruthy();

    // A discard that read the row before the apply landed must not hide it.
    expect(await adjustments.discardAdjustment(identity.userId, adjustment.id)).toBe(false);
  });
});
