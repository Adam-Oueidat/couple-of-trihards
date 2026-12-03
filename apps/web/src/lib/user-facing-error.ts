import { createLogger } from "@trihards/core";

const log = createLogger("user-facing-error");

/**
 * An error whose message was written for the athlete ("That draft isn't ready
 * to save."). Anything else that goes wrong (a libsql error, a Strava response
 * body, a stack-trace-shaped message) must not reach the page or be stored
 * where the page reads it: it is logged, and the athlete gets a generic line.
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

/**
 * The message safe to show for `err`: its own when it is a UserFacingError,
 * otherwise `fallback`, with the real error logged under `context`.
 */
export function userMessage(err: unknown, fallback: string, context?: Record<string, unknown>): string {
  if (err instanceof UserFacingError) return err.message;
  log.error(fallback, { ...context, error: err instanceof Error ? err.message : String(err) });
  return fallback;
}
