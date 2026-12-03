import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  decryptToken,
  encryptToken,
  isEncryptedToken,
  TokenCryptoError,
} from "./token-crypto";

const HEX_KEY = randomBytes(32).toString("hex");

describe("token-crypto", () => {
  const original = process.env.TOKEN_ENCRYPTION_KEY;
  afterEach(() => {
    if (original === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = original;
  });

  it("round-trips with a hex key", () => {
    process.env.TOKEN_ENCRYPTION_KEY = HEX_KEY;
    const stored = encryptToken("strava-access-123");
    expect(isEncryptedToken(stored)).toBe(true);
    expect(stored).not.toContain("strava-access-123");
    expect(decryptToken(stored)).toBe("strava-access-123");
  });

  it("round-trips with a base64 key and uses a fresh IV each time", () => {
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    const a = encryptToken("same");
    const b = encryptToken("same");
    expect(a).not.toBe(b);
    expect(decryptToken(a)).toBe("same");
    expect(decryptToken(b)).toBe("same");
  });

  it("stores plaintext when no key is configured", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    expect(encryptToken("plain")).toBe("plain");
  });

  it("passes legacy plaintext through on read, with or without a key", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    expect(decryptToken("legacy-token")).toBe("legacy-token");
    process.env.TOKEN_ENCRYPTION_KEY = HEX_KEY;
    expect(decryptToken("legacy-token")).toBe("legacy-token");
  });

  it("throws a clear error reading an encrypted value without a key", () => {
    process.env.TOKEN_ENCRYPTION_KEY = HEX_KEY;
    const stored = encryptToken("secret");
    delete process.env.TOKEN_ENCRYPTION_KEY;
    expect(() => decryptToken(stored)).toThrow(/TOKEN_ENCRYPTION_KEY is not set/);
  });

  it("rejects a tampered ciphertext or the wrong key", () => {
    process.env.TOKEN_ENCRYPTION_KEY = HEX_KEY;
    const stored = encryptToken("secret");
    const tampered = stored.slice(0, -2) + (stored.endsWith("A") ? "BB" : "AA");
    expect(() => decryptToken(tampered)).toThrow(TokenCryptoError);
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    expect(() => decryptToken(stored)).toThrow(TokenCryptoError);
  });

  it("rejects a key of the wrong length", () => {
    process.env.TOKEN_ENCRYPTION_KEY = "too-short";
    expect(() => encryptToken("x")).toThrow(/32 bytes/);
  });
});
