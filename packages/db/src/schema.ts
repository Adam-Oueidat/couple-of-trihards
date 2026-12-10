import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { RawPlannedSession, TriDiscipline } from "@trihards/core";

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

const createdAt = () =>
  integer("created_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000));

export const users = sqliteTable("users", {
  id: id(),
  stravaAthleteId: integer("strava_athlete_id").notNull().unique(),
  licenseId: text("license_id"),
  displayName: text("display_name"),
  firstSeenAt: integer("first_seen_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000)),
});

export const licenses = sqliteTable(
  "licenses",
  {
    id: id(),
    // sha256 hex digest of the plaintext key. The plaintext is only ever
    // shown once at generation time and is never persisted.
    keyHash: text("key_hash").notNull().unique(),
    // First chars of the plaintext key (e.g. "LIC-ABCD") for admin display,
    // so revoke/identify flows don't require knowing the full key.
    keyPrefix: text("key_prefix").notNull(),
    boundUserId: text("bound_user_id").references(() => users.id),
    createdByAdminAthleteId: integer("created_by_admin_athlete_id").notNull(),
    revokedAt: integer("revoked_at"),
    // Unix seconds at which an unredeemed key becomes invalid. Cleared
    // (set to NULL) once the key is claimed — bound licenses are permanent.
    // The sweep in admin actions deletes unbound rows past this point.
    expiresAt: integer("expires_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("licenses_bound_user_idx").on(t.boundUserId),
    index("licenses_expires_at_idx").on(t.expiresAt),
  ],
);

export const stravaTokens = sqliteTable("strava_tokens", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token").notNull(),
  expiresAt: integer("expires_at").notNull(),
  updatedAt: integer("updated_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000)),
});

export const mobileTokens = sqliteTable(
  "mobile_tokens",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    lastUsedAt: integer("last_used_at"),
    revokedAt: integer("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("mobile_tokens_user_idx").on(t.userId)],
);

// The athlete's private calendar-subscription link (an .ics feed that Apple
// Calendar, Google Calendar or Outlook polls). Calendar apps cannot sign in,
// so the link carries its own secret: looked up by its SHA-256 hash, and kept
// encrypted alongside so the Calendar tab can show the same link again. With
// no TOKEN_ENCRYPTION_KEY, token_enc stays null rather than holding the secret
// in the clear, and the link is shown once. One row per athlete; resetting the
// link replaces it, turning it off deletes it.
export const calendarFeeds = sqliteTable("calendar_feeds", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  tokenEnc: text("token_enc"),
  lastFetchedAt: integer("last_fetched_at"),
  createdAt: createdAt(),
});

// One-time codes for the mobile OAuth hand-off (PKCE). The Strava callback
// stores one here instead of putting a bearer token in the deep link; the app
// trades it, with the PKCE verifier, at POST /api/auth/mobile/token. Only the
// sha256 of the code is stored. A code is single-use (`consumed_at` is set by
// a conditional update) and lives a few minutes.
export const mobileAuthCodes = sqliteTable(
  "mobile_auth_codes",
  {
    id: id(),
    codeHash: text("code_hash").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // base64url(sha256(code_verifier)), from the app's /start request.
    codeChallenge: text("code_challenge").notNull(),
    expiresAt: integer("expires_at").notNull(),
    consumedAt: integer("consumed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("mobile_auth_codes_expires_idx").on(t.expiresAt)],
);

export const conversations = sqliteTable(
  "conversations",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedAt: integer("started_at")
      .notNull()
      .$defaultFn(() => Math.floor(Date.now() / 1000)),
    lastMessageAt: integer("last_message_at")
      .notNull()
      .$defaultFn(() => Math.floor(Date.now() / 1000)),
    // The finished chat's recap, or null while there is none. Rows written
    // before summary_claimed_at / learned_at existed may still hold an
    // "@@trilog-memory:" marker here; readers treat those as no recap.
    summary: text("summary"),
    // Unix seconds a request claimed this chat to summarise it; null when
    // nobody is. A claim older than a few minutes was lost and may be taken over.
    summaryClaimedAt: integer("summary_claimed_at"),
    // Unix seconds the chat was read for standing notes (learnFromAthlete), so
    // a recap that keeps failing is retried without re-learning.
    learnedAt: integer("learned_at"),
  },
  (t) => [index("conversations_user_idx").on(t.userId, t.lastMessageAt)],
);

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant", "tool_result"] }).notNull(),
    content: text("content").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("chat_messages_user_created_idx").on(t.userId, t.createdAt),
    index("chat_messages_conv_created_idx").on(t.conversationId, t.createdAt),
  ],
);

export const analyses = sqliteTable(
  "analyses",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activityId: text("activity_id").notNull(),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("analyses_user_activity_uq").on(t.userId, t.activityId)],
);

// The athlete's own private note on one of their activities ("cut it short,
// calf was tight"). Never sent to Strava. The coach analysis of the activity
// reads it, and saving it hands it to learnFromAthlete like anything else the
// athlete said. `activity_id` is text for the same reason as in `analyses`.
export const activityNotes = sqliteTable(
  "activity_notes",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activityId: text("activity_id").notNull(),
    text: text("text").notNull(),
    createdAt: createdAt(),
    updatedAt: integer("updated_at")
      .notNull()
      .$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [uniqueIndex("activity_notes_user_activity_uq").on(t.userId, t.activityId)],
);

export const goals = sqliteTable(
  "goals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdAt: createdAt(),
    // Unix seconds when the athlete archived it: done with, but kept to look
    // back on. Null while the goal is active.
    archivedAt: integer("archived_at"),
  },
  // Every read is "this athlete's goals".
  (t) => [index("goals_user_idx").on(t.userId)],
);

export const customWorkouts = sqliteTable(
  "custom_workouts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    discipline: text("discipline", { enum: ["swim", "ride", "run", "strength"] }).notNull(),
    name: text("name").notNull(),
    distanceKm: real("distance_km"),
    durationMin: real("duration_min"),
    notes: text("notes"),
    addedBy: text("added_by", { enum: ["athlete", "coach"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("custom_workouts_user_date_idx").on(t.userId, t.date)],
);

export const planOverrides = sqliteTable(
  "plan_overrides",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    originalDate: text("original_date").notNull(),
    newDate: text("new_date").notNull(),
    movedAt: integer("moved_at").notNull(),
    reason: text("reason"),
    hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
    // "I did not do this one, and here is why." Deliberately distinct from
    // `hidden`: a hidden session is gone from the plan, while a skipped one
    // stays on the calendar so the athlete — and the coach — can still see it
    // was prescribed. `skipReason` is its own column rather than a second use
    // of `reason` above, which carries the *move* reason: a session can be both
    // moved and skipped, and collapsing the two would make "moved to Thursday
    // because of work travel" indistinguishable from "not done at all".
    skipped: integer("skipped", { mode: "boolean" }).notNull().default(false),
    skipReason: text("skip_reason"),
    // Athlete edits to the session's own fields. Null means "unchanged, use
    // whatever the plan says", which is what keeps a re-upload of the same plan
    // from silently discarding edits — the override layers on top rather than
    // replacing the stored session.
    name: text("name"),
    type: text("type"),
    km: real("km"),
    durationMin: integer("duration_min"),
    // The training_plans row the session belonged to when the override was
    // written. Session ids are slugs of (date, name), so a later plan can hold
    // a session with the same id; an override whose plan_id names another
    // plan is ignored rather than applied to it. Null on rows written before
    // this column existed: those keep matching by session id alone. Not a
    // foreign key, so deleting a plan never cascades into the overrides.
    planId: text("plan_id"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.sessionId] })],
);

// An athlete's own training plan. One row is one whole plan.
//
// `sessions` is a JSON column rather than a `plan_sessions` child table because
// packages/core/src/plan.ts only ever consumes a plan whole: `matchSessions`,
// `plannedVsActualByWeek`, and the calendar all take a complete `TrainingPlan`
// and iterate `plan.sessions` in memory. Nothing queries, filters, or mutates a
// single session by id in SQL — reschedules and removals live in the separate
// `plan_overrides` table, keyed by the slug id derived from (date, name). A
// child table would therefore add a join plus re-ordering on every dashboard
// render and buy nothing, while the JSON column is a single row read that maps
// 1:1 onto `RawTrainingPlan`.
//
// Uploads are append-only: a new upload inserts a new row and the athlete's
// active plan is their most recent one, so an accidental upload never destroys
// the plan it replaced.
export const trainingPlans = sqliteTable(
  "training_plans",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // Where the plan came from: "Runna", "Coach", the uploaded file's origin.
    source: text("source").notNull(),
    // "multi" when sessions carry their own sports (a triathlon plan).
    discipline: text("discipline", { enum: ["swim", "ride", "run", "multi"] }).notNull(),
    startDate: text("start_date").notNull(),
    raceDate: text("race_date").notNull(),
    raceName: text("race_name").notNull(),
    // JSON array of { date, name, type, km } — validated by
    // parseRawTrainingPlan (@trihards/core) before it is ever written or read.
    sessions: text("sessions", { mode: "json" })
      .$type<RawPlannedSession[]>()
      .notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("training_plans_user_created_idx").on(t.userId, t.createdAt)],
);

export const personalBests = sqliteTable(
  "personal_bests",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    effortName: text("effort_name").notNull(),
    distance: integer("distance").notNull(),
    movingTime: integer("moving_time").notNull(),
    activityId: text("activity_id").notNull(),
    activityName: text("activity_name").notNull(),
    activityDate: text("activity_date").notNull(),
    updatedAt: integer("updated_at")
      .notNull()
      .$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [primaryKey({ columns: [t.userId, t.effortName] })],
);

// Resume cursor for the year-to-date personal-best backfill. Strava only returns
// `best_efforts` on the per-activity detail endpoint, so covering a whole year
// costs one API call per run — far past the 100-reads/15-min budget for a single
// request. The backfill therefore runs in bounded batches and records how far it
// got here: `syncedThrough` is the `start_date` (Unix seconds) of the last
// activity it processed, so the next batch resumes after it and a re-run of an
// already-synced year is free.
export const pbSyncState = sqliteTable("pb_sync_state", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  syncedThrough: integer("synced_through").notNull(),
  updatedAt: integer("updated_at")
    .notNull()
    .$defaultFn(() => Math.floor(Date.now() / 1000)),
});

// Durable cache for Strava API responses that back the dashboard render path
// (recent activities + the Fitness Profile's athlete detail/zones/stats). Stored
// in the database — not an in-memory Map — so it survives server restarts and is
// shared across serverless instances: a plain browser reload re-serves these
// rows instead of spending Strava rate-limit budget. Rows are refreshed only
// when explicitly invalidated (a fresh OAuth login or the dashboard "Sync"
// button), which deletes the athlete's rows so the next render refetches.
export const stravaCache = sqliteTable(
  "strava_cache",
  {
    athleteId: integer("athlete_id").notNull(),
    cacheKey: text("cache_key").notNull(),
    data: text("data").notNull(),
    fetchedAt: integer("fetched_at")
      .notNull()
      .$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [primaryKey({ columns: [t.athleteId, t.cacheKey] })],
);

/**
 * One activity's derived training-quality profile.
 *
 * Deliberately NOT in `strava_cache`: every dashboard Sync press calls
 * invalidateAthleteCache, which deletes that athlete's rows wholesale. These
 * rows cost one to two Strava reads each to rebuild, so a single button press
 * would throw away hours of accumulated scanning.
 *
 * What is stored is DERIVED, never raw. A 90-minute run sampled at 1 Hz across
 * five stream channels is several hundred kilobytes of JSON; the aggregates
 * below are about one, and answer every question the quality panel asks.
 */
export const activityQuality = sqliteTable(
  "activity_quality",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Text, matching analyses.activityId and personalBests.activityId: Strava
    // ids keep growing and JS numbers are not 64-bit safe.
    activityId: text("activity_id").notNull(),

    // Identity, copied so the panel can render without joining the cache.
    startDate: text("start_date").notNull(), // YYYY-MM-DD, athlete-local
    startedAt: integer("started_at").notNull(), // Unix seconds
    name: text("name").notNull(),
    workoutKey: text("workout_key").notNull(), // normalised, for same-workout comparison
    movingTime: integer("moving_time").notNull(),
    elapsedTime: integer("elapsed_time").notNull(),
    distance: real("distance").notNull(), // meters
    avgHr: integer("avg_hr"),
    maxHr: integer("max_hr"),

    // Seconds at each 1 bpm bucket (see HR_HIST_MIN/MAX in @trihards/core),
    // NOT five zone totals. Zone boundaries are the least stable input in the
    // feature: an athlete who sets custom zones, or whose /athlete/zones call
    // starts succeeding, would invalidate every stored bucket and force a full
    // re-scan at a Strava read apiece. A histogram is re-bucketable for free,
    // which makes the zone model a read-time decision instead of a stored one.
    hrSeconds: text("hr_seconds", { mode: "json" }).$type<number[] | null>(),
    hrCoverage: real("hr_coverage"), // attributed seconds / elapsed, 0..1

    decoupling: real("decoupling"),
    decouplingEligible: integer("decoupling_eligible", { mode: "boolean" })
      .notNull()
      .default(false),

    // Session structure from the lap file; null when laps were not fetched.
    structureKind: text("structure_kind", {
      enum: ["intervals", "steady", "progression", "unknown"],
    }),
    sets: text("sets", { mode: "json" }).$type<unknown[] | null>(),
    workSeconds: integer("work_seconds"),
    recoverySeconds: integer("recovery_seconds"),

    // Provenance, so the panel can say honestly what it has and the scan knows
    // what is worth retrying.
    streamStatus: text("stream_status", {
      enum: ["ok", "partial", "none", "error"],
    }).notNull(),
    lapStatus: text("lap_status", {
      enum: ["ok", "auto-laps", "none", "skipped", "error"],
    }).notNull(),
    attempts: integer("attempts").notNull().default(1),
    // The only invalidation lever: bump it and every row re-derives.
    schemaVersion: integer("schema_version").notNull(),
    derivedAt: integer("derived_at")
      .notNull()
      .$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.activityId] }),
    index("activity_quality_user_started_idx").on(t.userId, t.startedAt),
    index("activity_quality_user_workout_idx").on(t.userId, t.workoutKey),
  ],
);

/**
 * Progress metadata for the multi-batch backfills.
 *
 * `pb_sync_state` cannot host a second scan — it is user-scoped with a single
 * scalar cursor — so `kind` is the generalisation. That table is deliberately
 * left in place rather than migrated: moving a live cursor buys nothing and a
 * mistake would re-spend a year of personal-best reads.
 *
 * Note this carries no cursor of its own. The quality scan finds its pending
 * work by anti-joining activity_quality against the cached activity list, so
 * the rows themselves ARE the progress record. What lives here is only what the
 * UI wants to report back.
 */
export const scanState = sqliteTable(
  "scan_state",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["quality"] }).notNull(),
    lastRunAt: integer("last_run_at").notNull(),
    lastResult: text("last_result"), // "done" | "rate-limited" | "error"
    updatedAt: integer("updated_at")
      .notNull()
      .$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);

// A plan the coach is writing, or has written, before the athlete saves it.
// Generation runs in the background (it can outlast a request timeout), so
// the request, progress and result live here and the page polls for them.
// `input` and `result` are JSON; the result is re-validated before it is saved.
// A revision ("more running, please") is a new row pointing at the version it
// changes, so the athlete can step back to it.
export const planDrafts = sqliteTable(
  "plan_drafts",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "ready", "failed", "saved", "discarded"] }).notNull(),
    input: text("input", { mode: "json" }).notNull().$type<Record<string, unknown>>(),
    // Revisions only: the version this one changes, what the athlete asked,
    // whether they overrode the coach's concerns, and how many revisions deep.
    parentId: text("parent_id"),
    feedback: text("feedback"),
    insist: integer("insist", { mode: "boolean" }).notNull().default(false),
    revision: integer("revision").notNull().default(0),
    result: text("result", { mode: "json" }).$type<Record<string, unknown>>(),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: integer("updated_at")
      .notNull()
      .$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [index("plan_drafts_user_created_idx").on(t.userId, t.createdAt)],
);

// A change to the athlete's plan the coach has proposed ("my knee is sore,
// go lighter for two weeks"). Written in the background like a draft; applied
// only when the athlete approves, at which point `result.previous` keeps the
// sessions it replaced so the change can be undone.
export const planAdjustments = sqliteTable(
  "plan_adjustments",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => trainingPlans.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "ready", "failed", "applied", "discarded"] }).notNull(),
    request: text("request").notNull(),
    result: text("result", { mode: "json" }).$type<Record<string, unknown>>(),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: integer("updated_at")
      .notNull()
      .$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [index("plan_adjustments_user_created_idx").on(t.userId, t.createdAt)],
);

// The long-term half of the coach's shared memory (see apps/web/src/lib/brain.ts):
// one thing the athlete said that stays true past this week and cannot be read
// from their training data — a niggle, the days they cannot train, kit they do
// not own. Every AI surface reads these and every one can add to them. A note
// that stops being true is archived rather than deleted, so it stays on record.
export const athleteNotes = sqliteTable(
  "athlete_notes",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: ["health", "availability", "preference", "equipment", "background", "agreement"],
    }).notNull(),
    text: text("text").notNull(),
    // Where the athlete said it.
    source: text("source", { enum: ["chat", "plan_request", "plan_adjustment"] }).notNull(),
    // Athlete-local date it was said or last confirmed, YYYY-MM-DD.
    notedOn: text("noted_on").notNull(),
    // Sports this note rules out altogether ("cannot swim, new tattoo"), and the
    // last day it does when the athlete gave one. The rule-based suggestions
    // have no model to read the text with, so they read these.
    rulesOut: text("rules_out", { mode: "json" }).$type<TriDiscipline[]>(),
    rulesOutUntil: text("rules_out_until"),
    archivedAt: integer("archived_at"),
    createdAt: createdAt(),
  },
  (t) => [index("athlete_notes_user_idx").on(t.userId, t.archivedAt)],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type License = typeof licenses.$inferSelect;
export type NewLicense = typeof licenses.$inferInsert;
export type Goal = typeof goals.$inferSelect;
export type CustomWorkout = typeof customWorkouts.$inferSelect;
export type PlanOverride = typeof planOverrides.$inferSelect;
export type TrainingPlanRow = typeof trainingPlans.$inferSelect;
export type NewTrainingPlanRow = typeof trainingPlans.$inferInsert;
export type PersonalBest = typeof personalBests.$inferSelect;
export type PbSyncState = typeof pbSyncState.$inferSelect;
export type Analysis = typeof analyses.$inferSelect;
export type ActivityNoteRow = typeof activityNotes.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type StravaToken = typeof stravaTokens.$inferSelect;
export type MobileToken = typeof mobileTokens.$inferSelect;
export type MobileAuthCode = typeof mobileAuthCodes.$inferSelect;
export type CalendarFeed = typeof calendarFeeds.$inferSelect;
export type StravaCacheEntry = typeof stravaCache.$inferSelect;
export type ActivityQualityRow = typeof activityQuality.$inferSelect;
export type NewActivityQualityRow = typeof activityQuality.$inferInsert;
export type ScanStateRow = typeof scanState.$inferSelect;
export type PlanDraftRow = typeof planDrafts.$inferSelect;
export type PlanAdjustmentRow = typeof planAdjustments.$inferSelect;

// Suppress unused-import warning for `sql` if no schema entry uses it.
void sql;
export type AthleteNoteRow = typeof athleteNotes.$inferSelect;
