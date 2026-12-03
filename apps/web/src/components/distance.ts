import { getDiscipline, type StravaActivity } from "@trihards/core";

// One convention for distance across the dashboard. Swims read in metres with
// a thousands separator ("1,812 m"), the triathlon convention — a pool session
// is counted in lengths, and "1.8 km" hides the 12 m that matter. Everything
// else reads in kilometres.
const METRES_FMT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** Metres as a bare number, e.g. "1,812" — for layouts that set the unit apart. */
export function formatMetres(metres: number): string {
  return METRES_FMT.format(Math.round(metres));
}

/** Swim distance in metres, e.g. "1,812 m". */
export function formatSwimMetres(metres: number): string {
  return `${formatMetres(metres)} m`;
}

/** An activity's distance in its discipline's unit: metres for swims, km otherwise. */
export function formatActivityDistance(a: StravaActivity, kmDigits = 1): string {
  if (getDiscipline(a) === "swim") return formatSwimMetres(a.distance);
  return `${(a.distance / 1000).toFixed(kmDigits)} km`;
}
