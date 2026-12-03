import { daysBetween } from "./coach-dates";

// Starter questions for the coach's empty state, picked from what the
// dashboard already holds. Pure so it can be tested without React, and so the
// panel shows questions that fit this athlete rather than the same three for
// everyone.
//
// An athlete without a plan has no plan: the "no plan" branch asks about
// writing one, it never falls back to a default.

export interface CoachSuggestionInput {
  /** Athlete-local YYYY-MM-DD. */
  today: string;
  /** The active plan's summary, or null when the athlete has none. */
  plan: { raceName: string; raceDate: string } | null;
  /** Latest Form (TSB), or null when there is no load history. */
  tsb: number | null;
  /** The most recent activity, or null when there are none. */
  latestActivity: { name: string } | null;
}

/** Days out from race day at which the taper question takes over. */
export const TAPER_WINDOW_DAYS = 21;
/** Form at or below this reads as overreaching (OverviewHero's "Overreaching"). */
export const OVERREACHING_TSB = -25;
/** Form at or above this reads as very fresh (OverviewHero's top band). */
export const VERY_FRESH_TSB = 15;
const MAX_NAME = 28;

const FALLBACKS = [
  "What should I focus on this week?",
  "How is my training load trending?",
  "What would make my next long session better?",
  "How should I fuel my longer sessions?",
];

/** Shortens a race or activity name so the question stays one short line. */
export function shortName(name: string): string {
  const clean = name.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_NAME) return clean;
  return `${clean.slice(0, MAX_NAME - 1).trimEnd()}…`;
}

/** Exactly three short questions, most specific first. */
export function coachSuggestions(input: CoachSuggestionInput): string[] {
  const out: string[] = [];
  const add = (q: string) => {
    if (out.length < 3 && !out.includes(q)) out.push(q);
  };

  const { plan, today, tsb, latestActivity } = input;
  if (!plan) {
    add("What should a first training plan look like for me?");
  } else {
    const race = plan.raceName.trim() ? shortName(plan.raceName) : "";
    const days = /^\d{4}-\d{2}-\d{2}$/.test(plan.raceDate) ? daysBetween(today, plan.raceDate) : null;
    if (days != null && days < 0) {
      add("My plan is finished. What should come next?");
    } else if (days != null && days <= TAPER_WINDOW_DAYS) {
      add(race ? `How should I taper for ${race}?` : "How should I taper for my race?");
    } else if (race) {
      add(`Am I on track for ${race}?`);
    } else {
      add("Am I on track with my plan?");
    }
  }

  if (tsb != null && tsb <= OVERREACHING_TSB) add("Am I overreaching right now?");
  else if (tsb != null && tsb >= VERY_FRESH_TSB) add("I feel fresh. Should I push harder this week?");

  const activityName = latestActivity?.name.trim();
  if (activityName) add(`How did my ${shortName(activityName)} go?`);

  for (const q of FALLBACKS) add(q);
  return out;
}
