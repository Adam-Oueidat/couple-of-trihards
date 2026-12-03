"use client";

import { Fragment } from "react";

export interface SummaryStat {
  label: string;
  value: string;
  /**
   * A colour per part of the figure ("157 / 183" has two), for the few
   * figures that sit in an intensity zone. Everything else stays neutral.
   */
  tones?: (string | undefined)[];
  /** The value is a name (the gear), not a figure: set it as ordinary text. */
  text?: boolean;
}

// Units as the modal's formatters write them, longest first so "km/h" is not
// read as "km" and "W (est.)" not as "W". A percent sign stays on its number.
const UNITS = [
  "W (est.)",
  "km/h",
  "m/km",
  "/100m",
  "/km",
  "bpm",
  "rpm",
  "spm",
  "kcal",
  "km",
  "kJ",
  "W",
  "m",
];

/**
 * Split a formatted value into its figure and its unit, so the figure can be
 * set large and the unit small: "33.17 km" → ["33.17", "km"]. A duration
 * ("1h 2m"), a bare number or anything unrecognised stays whole.
 */
export function splitUnit(value: string): { figure: string; unit: string | null } {
  for (const unit of UNITS) {
    if (!value.endsWith(unit)) continue;
    const figure = value.slice(0, -unit.length).trimEnd();
    // Only a figure ending in a digit carries a unit: "55m" and "1h 2m" are
    // durations, where the letters belong to the number.
    if (!/\d$/.test(figure) || (unit === "m" && !value.endsWith(" m"))) continue;
    return { figure, unit };
  }
  return { figure: value, unit: null };
}

/**
 * The figures of an activity: one ruled grid rather than a box per number, so
 * the eye lands on the figures and not on thirteen identical frames. Figures
 * are set large in the data face; units and the slash of a pair ("157 / 183")
 * are small and muted, since they are the same on every activity. A figure
 * that sits in an intensity zone (heart rate, power, IF) is set in that zone's
 * colour, so a hard session reads differently from an easy one at a glance.
 *
 * `lead` is the headline row at the top of the modal, a step larger than the
 * sport-specific groups below it.
 *
 * Two columns on a phone, four from `sm`. The 1px gaps over the hairline
 * colour draw the rules; the grid is padded to whole rows so a short last row
 * does not leave a block of that colour showing.
 */
export function SummaryStats({ stats, lead = false }: { stats: SummaryStat[]; lead?: boolean }) {
  const blanks = (4 - (stats.length % 4)) % 4;
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-gray-700 bg-gray-700 sm:grid-cols-4">
      {stats.map((s) => {
        if (s.text) {
          return (
            <div key={s.label} className="min-w-0 bg-gray-900 px-4 py-3">
              <dt className="text-xs leading-4 text-gray-500">{s.label}</dt>
              <dd className={`mt-1 text-sm text-white ${lead ? "leading-8" : "leading-7"}`}>
                <span className="inline-block align-middle leading-5">{s.value}</span>
              </dd>
            </div>
          );
        }
        const { figure, unit } = splitUnit(s.value);
        const parts = figure.split(" / ");
        return (
          <div key={s.label} className="min-w-0 bg-gray-900 px-3 py-3 sm:px-4">
            <dt className="text-xs leading-4 text-gray-500">{s.label}</dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
              <span
                className={`font-data tabular-nums text-white ${
                  lead ? "text-xl leading-7 sm:text-2xl sm:leading-8" : "text-xl leading-7"
                }`}
              >
                {parts.map((p, i) => (
                  <Fragment key={i}>
                    {i > 0 && <span className="px-0.5 text-gray-600 sm:px-1">/</span>}
                    {s.tones?.[i] ? <span style={{ color: s.tones[i] }}>{p}</span> : p}
                  </Fragment>
                ))}
              </span>
              {unit && <span className="text-xs leading-4 text-gray-500">{unit}</span>}
            </dd>
          </div>
        );
      })}
      {/* Odd counts leave a blank only in the last row of the widest layout. */}
      {Array.from({ length: blanks }, (_, i) => (
        <div
          key={`blank-${i}`}
          aria-hidden
          className={`bg-gray-900 ${stats.length % 2 === 0 || i > 0 ? "hidden sm:block" : ""}`}
        />
      ))}
    </dl>
  );
}
