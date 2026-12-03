import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { Db } from "./client";
import { licenses, users } from "./schema";

export type LicenseClaimResult =
  | { ok: true; licenseId: string }
  | { ok: false; reason: "already_licensed" | "invalid_key" };

/**
 * Binds the unredeemed key with this hash to the user, atomically.
 *
 * Two statements in one batch (a single write transaction): the first points
 * `users.license_id` at the key only if the user holds no live licence and the
 * key is still claimable; the second binds the key only if the first just did.
 * Every condition is evaluated under the write lock, so two simultaneous
 * requests can neither both claim one key nor give one athlete two keys. A
 * `license_id` naming a deleted (revoked) licence counts as unlicensed, since
 * revocation hard-deletes the row and leaves the pointer behind.
 */
export async function claimLicense(
  db: Db,
  userId: string,
  keyHash: string,
  now: number = Math.floor(Date.now() / 1000),
): Promise<LicenseClaimResult> {
  const claimable = and(
    eq(licenses.keyHash, keyHash),
    isNull(licenses.boundUserId),
    isNull(licenses.revokedAt),
    or(isNull(licenses.expiresAt), gt(licenses.expiresAt, now)),
  );
  const claimableId = db.select({ id: licenses.id }).from(licenses).where(claimable);

  const [pointed, bound] = await db.batch([
    db
      .update(users)
      .set({ licenseId: sql`${claimableId}` })
      .where(
        and(
          eq(users.id, userId),
          sql`EXISTS ${claimableId}`,
          sql`NOT EXISTS (SELECT 1 FROM ${licenses} WHERE (${licenses.id} = ${users.licenseId} OR ${licenses.boundUserId} = ${users.id}) AND ${licenses.revokedAt} IS NULL)`,
        ),
      )
      .returning({ licenseId: users.licenseId }),
    db
      .update(licenses)
      // Bound keys are permanent, so the redemption deadline goes.
      .set({ boundUserId: userId, expiresAt: null })
      .where(
        and(
          claimable,
          sql`${licenses.id} = (SELECT ${users.licenseId} FROM ${users} WHERE ${users.id} = ${userId})`,
        ),
      )
      .returning({ id: licenses.id }),
  ]);

  if (pointed.length === 1 && bound.length === 1) return { ok: true, licenseId: bound[0].id };

  const [live] = await db
    .select({ id: licenses.id })
    .from(licenses)
    .where(and(eq(licenses.boundUserId, userId), isNull(licenses.revokedAt)));
  return { ok: false, reason: live ? "already_licensed" : "invalid_key" };
}
