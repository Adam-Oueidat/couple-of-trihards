import seedPlanData from "./data/runna-plan.json" with { type: "json" };
import { buildTrainingPlan, type RawTrainingPlan, type TrainingPlan } from "./plan";

/**
 * The bundled Runna plan, kept ONLY as an explicit seed for the one-time
 * backfill that assigns it to the athlete it was actually written for
 * (packages/db/scripts/backfill-seed-plan.ts).
 *
 * It is deliberately NOT a runtime default. Every plan-aware function in core
 * takes the athlete's plan as a required parameter, so no read path can hand
 * this plan to an athlete who never uploaded it. Serving it as a fallback is
 * what let one athlete's sessions surface in another athlete's coaching.
 *
 * It lives behind its own entry point, `@trihards/core/seed-plan`, and is not
 * re-exported from the package root: importing the root from a client
 * component would otherwise ship the whole plan JSON to the browser.
 */
export const SEED_PLAN: TrainingPlan = buildTrainingPlan(
  seedPlanData as RawTrainingPlan,
);
