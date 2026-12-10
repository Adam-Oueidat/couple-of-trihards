import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createLogger } from "@trihards/core";

const log = createLogger("token-crypto");

/**
 * At-rest encryption for Strava credentials in `strava_tokens`.
 *
 * Opt-in and backward compatible:
 *  - With TOKEN_ENCRYPTION_KEY set, writes store `enc:v1:<iv>:<tag>:<ct>`
 *    (AES-256-GCM, base64url parts). Without it, writes store plaintext.
 *  - Reads decrypt anything carrying the `enc:v1:` prefix and pass every other
 *    value through untouched, so rows written before the key existed keep
 *    working and are re-encrypted the next time they are written (every token
 *    refresh rewrites the row).
 *
 * The key is 32 bytes, given as 64 hex characters or base64. Generate one with
 * `openssl rand -hex 32`.
 */

const PREFIX = "enc:v1:";
const IV_BYTES = 12;

export class TokenCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenCryptoError";
  }
}

function parseKey(raw: string): Buffer {
  const trimmed = raw.trim();
  const key = /^[0-9a-fA-F]{64}$/.test(trimmed)
    ? Buffer.from(trimmed, "hex")
    : Buffer.from(trimmed, "base64");
  if (key.length !== 32) {
    throw new TokenCryptoError(
      "TOKEN_ENCRYPTION_KEY must be 32 bytes (64 hex chars or base64); generate one with `openssl rand -hex 32`",
    );
  }
  return key;
}

let warnedPlaintextInProduction = false;

/** The configured key, or null when encryption is not enabled. */
function configuredKey(): Buffer | null {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (raw && raw.trim()) return parseKey(raw);
  // Encryption stays opt-in so a deploy without the key keeps working, but in
  // production that means Strava refresh tokens sit readable in the database.
  // Said once, loudly, rather than silently.
  if (process.env.NODE_ENV === "production" && !warnedPlaintextInProduction) {
    warnedPlaintextInProduction = true;
    log.error(
      "TOKEN_ENCRYPTION_KEY is not set: Strava tokens are stored unencrypted. " +
        "Set it to 32 random bytes (openssl rand -hex 32).",
    );
  }
  return null;
}

/** Whether TOKEN_ENCRYPTION_KEY is set, i.e. encryptToken really encrypts. */
export function canEncryptTokens(): boolean {
  return configuredKey() !== null;
}

export function isEncryptedToken(value: string): boolean {
  return value.startsWith(PREFIX);
}

/** Encrypts when a key is configured; otherwise returns the value unchanged. */
export function encryptToken(plaintext: string, key = configuredKey()): string {
  if (!key) return plaintext;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ct.toString("base64url")}`;
}

/** Decrypts an `enc:v1:` value; any other value is legacy plaintext and is
 *  returned as-is. Throws if an encrypted value is read without a key. */
export function decryptToken(stored: string, key = configuredKey()): string {
  if (!isEncryptedToken(stored)) return stored;
  if (!key) {
    throw new TokenCryptoError(
      "Found an encrypted Strava token but TOKEN_ENCRYPTION_KEY is not set",
    );
  }
  const parts = stored.slice(PREFIX.length).split(":");
  if (parts.length !== 3) throw new TokenCryptoError("Malformed encrypted token");
  const [iv, tag, ct] = parts.map((p) => Buffer.from(p, "base64url"));
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    throw new TokenCryptoError(
      "Could not decrypt Strava token (wrong TOKEN_ENCRYPTION_KEY or corrupted value)",
    );
  }
}
