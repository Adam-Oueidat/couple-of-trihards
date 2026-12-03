import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { claimLicense, licenses, users, type Db } from "../src";
import { makeTestDb } from "./setup";

function hashKey(k: string): string {
  return createHash("sha256").update(k.toUpperCase()).digest("hex");
}

describe("license atomic claim", () => {
  let db: Db;
  let userAId: string;
  let userBId: string;
  let licenseId: string;
  const KEY = "LIC-TEST-0001-AAAA";

  beforeEach(async () => {
    ({ db } = await makeTestDb());

    const [a] = await db
      .insert(users)
      .values({ stravaAthleteId: 1 })
      .returning({ id: users.id });
    const [b] = await db
      .insert(users)
      .values({ stravaAthleteId: 2 })
      .returning({ id: users.id });
    userAId = a.id;
    userBId = b.id;

    const [lic] = await db
      .insert(licenses)
      .values({
        keyHash: hashKey(KEY),
        keyPrefix: KEY.slice(0, 8),
        createdByAdminAthleteId: 999,
      })
      .returning({ id: licenses.id });
    licenseId = lic.id;
  });

  async function claim(userId: string, key: string) {
    return db
      .update(licenses)
      .set({ boundUserId: userId })
      .where(
        and(
          eq(licenses.keyHash, hashKey(key)),
          isNull(licenses.boundUserId),
          isNull(licenses.revokedAt),
        ),
      )
      .returning({ id: licenses.id });
  }

  it("first claim wins; second claim sees no rows", async () => {
    const first = await claim(userAId, KEY);
    expect(first).toHaveLength(1);

    const second = await claim(userBId, KEY);
    expect(second).toHaveLength(0);

    const [row] = await db.select().from(licenses).where(eq(licenses.id, licenseId));
    expect(row.boundUserId).toBe(userAId);
  });

  it("wrong key (different hash) cannot claim", async () => {
    const result = await claim(userAId, "LIC-WRNG-WRNG-WRNG");
    expect(result).toHaveLength(0);
  });

  it("revoked license cannot be claimed", async () => {
    await db
      .update(licenses)
      .set({ revokedAt: Math.floor(Date.now() / 1000) })
      .where(eq(licenses.id, licenseId));

    const result = await claim(userAId, KEY);
    expect(result).toHaveLength(0);
  });

  it("unique constraint prevents duplicate hashes", async () => {
    await expect(
      db
        .insert(licenses)
        .values({
          keyHash: hashKey(KEY),
          keyPrefix: KEY.slice(0, 8),
          createdByAdminAthleteId: 999,
        }),
    ).rejects.toThrow();
  });
});

describe("claimLicense", () => {
  let db: Db;
  let userAId: string;
  let userBId: string;
  const K1 = "LIC-TEST-0001-AAAA";
  const K2 = "LIC-TEST-0002-BBBB";

  beforeEach(async () => {
    ({ db } = await makeTestDb());
    const [a] = await db.insert(users).values({ stravaAthleteId: 1 }).returning({ id: users.id });
    const [b] = await db.insert(users).values({ stravaAthleteId: 2 }).returning({ id: users.id });
    userAId = a.id;
    userBId = b.id;
    for (const k of [K1, K2]) {
      await db.insert(licenses).values({
        keyHash: hashKey(k),
        keyPrefix: k.slice(0, 8),
        createdByAdminAthleteId: 999,
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });
    }
  });

  async function boundTo(userId: string) {
    return db.select().from(licenses).where(eq(licenses.boundUserId, userId));
  }

  it("binds the key and points the user at it, clearing the expiry", async () => {
    const res = await claimLicense(db, userAId, hashKey(K1));
    expect(res.ok).toBe(true);
    const [lic] = await boundTo(userAId);
    expect(lic.expiresAt).toBeNull();
    const [u] = await db.select().from(users).where(eq(users.id, userAId));
    expect(u.licenseId).toBe(lic.id);
  });

  it("two users racing for one key: exactly one wins", async () => {
    const [a, b] = await Promise.all([
      claimLicense(db, userAId, hashKey(K1)),
      claimLicense(db, userBId, hashKey(K1)),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const loser = a.ok ? b : a;
    expect(loser).toEqual({ ok: false, reason: "invalid_key" });
    const [loserUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, a.ok ? userBId : userAId));
    expect(loserUser.licenseId).toBeNull();
  });

  it("one user racing two keys: only one key is burned", async () => {
    const [a, b] = await Promise.all([
      claimLicense(db, userAId, hashKey(K1)),
      claimLicense(db, userAId, hashKey(K2)),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(a.ok ? b : a).toEqual({ ok: false, reason: "already_licensed" });
    expect(await boundTo(userAId)).toHaveLength(1);
    const unbound = await db.select().from(licenses).where(isNull(licenses.boundUserId));
    expect(unbound).toHaveLength(1);
  });

  it("a user whose licence was revoked (deleted) can claim a new key", async () => {
    expect((await claimLicense(db, userAId, hashKey(K1))).ok).toBe(true);
    await db.delete(licenses).where(eq(licenses.keyHash, hashKey(K1)));
    expect((await claimLicense(db, userAId, hashKey(K2))).ok).toBe(true);
  });

  it("an expired key cannot be claimed", async () => {
    await db
      .update(licenses)
      .set({ expiresAt: Math.floor(Date.now() / 1000) - 1 })
      .where(eq(licenses.keyHash, hashKey(K1)));
    expect(await claimLicense(db, userAId, hashKey(K1))).toEqual({
      ok: false,
      reason: "invalid_key",
    });
    const [u] = await db.select().from(users).where(eq(users.id, userAId));
    expect(u.licenseId).toBeNull();
  });
});
