import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

process.env.TURSO_DATABASE_URL = ":memory:";

const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../../packages/db/migrations", import.meta.url),
);

let mod: typeof import("./mobile-auth-codes");
let db: ReturnType<typeof import("@trihards/db").getDb>;
let schema: typeof import("@trihards/db");

beforeAll(async () => {
  schema = await import("@trihards/db");
  const { sql } = await import("drizzle-orm");
  db = schema.getDb();
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const text = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    for (const stmt of text.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean)) {
      await db.run(sql.raw(stmt));
    }
  }
  await db.insert(schema.users).values({ id: "m1", stravaAthleteId: 4242 });
  mod = await import("./mobile-auth-codes");
});

const newVerifier = () => randomBytes(32).toString("base64url");

describe("parseCodeChallenge", () => {
  const good = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

  it("accepts an S256 challenge", () => {
    expect(mod.parseCodeChallenge(good, "S256")).toEqual({ ok: true, challenge: good });
  });

  it("rejects a missing challenge", () => {
    expect(mod.parseCodeChallenge(null, "S256").ok).toBe(false);
    expect(mod.parseCodeChallenge("", "S256").ok).toBe(false);
  });

  it("rejects plain, a missing method, or a malformed challenge", () => {
    expect(mod.parseCodeChallenge(good, "plain").ok).toBe(false);
    expect(mod.parseCodeChallenge(good, null).ok).toBe(false);
    expect(mod.parseCodeChallenge("short", "S256").ok).toBe(false);
    expect(mod.parseCodeChallenge(`${good.slice(0, 42)}=`, "S256").ok).toBe(false);
  });

  it("matches the RFC 7636 appendix B example", () => {
    expect(mod.s256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(good);
  });
});

describe("redeeming a mobile auth code", () => {
  it("returns the user for the right verifier, once", async () => {
    const verifier = newVerifier();
    const code = await mod.createMobileAuthCode("m1", mod.s256(verifier));
    expect(await mod.redeemMobileAuthCode(code, verifier)).toBe("m1");
    expect(await mod.redeemMobileAuthCode(code, verifier)).toBeNull();
  });

  it("lets only one of two concurrent redemptions through", async () => {
    const verifier = newVerifier();
    const code = await mod.createMobileAuthCode("m1", mod.s256(verifier));
    const results = await Promise.all([
      mod.redeemMobileAuthCode(code, verifier),
      mod.redeemMobileAuthCode(code, verifier),
    ]);
    expect(results.filter(Boolean)).toEqual(["m1"]);
  });

  it("rejects a wrong verifier, and the code is burned", async () => {
    const verifier = newVerifier();
    const code = await mod.createMobileAuthCode("m1", mod.s256(verifier));
    expect(await mod.redeemMobileAuthCode(code, newVerifier())).toBeNull();
    expect(await mod.redeemMobileAuthCode(code, verifier)).toBeNull();
  });

  it("rejects an expired code", async () => {
    const { eq } = await import("drizzle-orm");
    const verifier = newVerifier();
    const code = await mod.createMobileAuthCode("m1", mod.s256(verifier));
    await db
      .update(schema.mobileAuthCodes)
      .set({ expiresAt: Math.floor(Date.now() / 1000) - 1 })
      .where(eq(schema.mobileAuthCodes.codeChallenge, mod.s256(verifier)));
    expect(await mod.redeemMobileAuthCode(code, verifier)).toBeNull();
  });

  it("rejects an unknown code and never stores the plaintext", async () => {
    const verifier = newVerifier();
    const code = await mod.createMobileAuthCode("m1", mod.s256(verifier));
    expect(await mod.redeemMobileAuthCode("not-a-code", verifier)).toBeNull();
    const rows = await db.select().from(schema.mobileAuthCodes);
    expect(rows.some((r) => r.codeHash === code)).toBe(false);
  });

  it("validates verifiers per RFC 7636", () => {
    expect(mod.isValidCodeVerifier(newVerifier())).toBe(true);
    expect(mod.isValidCodeVerifier("x".repeat(42))).toBe(false);
    expect(mod.isValidCodeVerifier("x".repeat(129))).toBe(false);
    expect(mod.isValidCodeVerifier(`${"x".repeat(42)}!`)).toBe(false);
    expect(mod.isValidCodeVerifier(undefined)).toBe(false);
  });
});
