"use client";

import { formatDuration, type ActivityMetrics, type RideMetrics } from "@trihards/core";
import { SummaryStats, type SummaryStat } from "./SummaryStats";
import { formatPaceValue } from "./format";
import { powerZoneOf, zoneColor, zoneInk } from "./zones";

function rideStats(m: RideMetrics): SummaryStat[] {
  const est = m.powerSource === "estimated" ? " (est.)" : "";
  // Power figures take the colour of the zone they sit in, when there is an
  // FTP to place them against.
  const ink = (watts: number | null | undefined) =>
    m.ftp && watts != null ? zoneInk(powerZoneOf(watts, m.ftp)) : undefined;
  return [
    ...(m.avgPower != null
      ? [
          {
            label: m.normalizedPower != null ? "Avg / NP" : "Avg power",
            value:
              m.normalizedPower != null
                ? `${m.avgPower} / ${m.normalizedPower} W${est}`
                : `${m.avgPower} W${est}`,
            tones: [ink(m.avgPower), ink(m.normalizedPower)],
          },
        ]
      : []),
    ...(m.maxPower ? [{ label: "Max power", value: `${m.maxPower} W` }] : []),
    ...(m.intensityFactor != null
      ? [
          {
            label: "IF / TSS",
            value: `${m.intensityFactor.toFixed(2)} / ${m.tss ?? "-"}`,
            // IF is a fraction of FTP, so it has a zone; TSS is a load, not an intensity.
            tones: [zoneInk(powerZoneOf(m.intensityFactor, 1))],
          },
        ]
      : []),
    ...(m.wattsPerKg != null ? [{ label: "W/kg", value: m.wattsPerKg.toFixed(2) }] : []),
    ...(m.workKj != null ? [{ label: "Work", value: `${m.workKj} kJ` }] : []),
    ...(m.variabilityIndex != null
      ? [{ label: "Variability", value: m.variabilityIndex.toFixed(2) }]
      : []),
    ...(m.avgCadence != null ? [{ label: "Cadence", value: `${m.avgCadence} rpm` }] : []),
    ...(m.coastingPct != null ? [{ label: "Coasting", value: `${m.coastingPct}%` }] : []),
    ...(m.decouplingPct != null ? [{ label: "Pw:HR drift", value: `${m.decouplingPct}%` }] : []),
  ];
}

function runStats(m: Extract<ActivityMetrics, { kind: "run" }>): SummaryStat[] {
  return [
    ...(m.avgCadence != null ? [{ label: "Cadence", value: `${m.avgCadence} spm` }] : []),
    ...(m.gradeAdjustedSpeed
      ? [{ label: "Grade-adj. pace", value: `${formatPaceValue(1000 / m.gradeAdjustedSpeed / 60)}/km` }]
      : []),
    // Below ~5 m/km a run is flat enough that climbing says nothing.
    ...(m.climbPerKm != null && m.climbPerKm >= 5
      ? [{ label: "Climbing", value: `${m.climbPerKm} m/km` }]
      : []),
    ...(m.avgPower != null ? [{ label: "Run power", value: `${m.avgPower} W` }] : []),
    ...(m.decouplingPct != null ? [{ label: "Pa:HR drift", value: `${m.decouplingPct}%` }] : []),
  ];
}

/** Coggan zone colours, easy to hard. */

function PowerZones({ zones }: { zones: NonNullable<RideMetrics["powerZones"]> }) {
  const total = zones.reduce((a, z) => a + z.seconds, 0);
  if (total === 0) return null;
  return (
    <div>
      <h3 className="label mb-2">Time in power zones</h3>
      <div className="flex h-2 rounded-sm overflow-hidden bg-gray-800">
        {zones.map((z) =>
          z.seconds > 0 ? (
            <div
              key={z.zone}
              style={{ width: `${(z.seconds / total) * 100}%`, background: zoneColor(z.zone) }}
              title={`Z${z.zone} ${z.name}`}
            />
          ) : null,
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {zones
          .filter((z) => z.seconds > 0)
          .map((z) => (
            <span
              key={z.zone}
              className="inline-flex h-8 items-center gap-2 px-3 rounded-lg border border-gray-700 bg-gray-800 text-[13px]"
            >
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ background: zoneColor(z.zone) }}
              />
              <span className="text-gray-400">
                Z{z.zone} {z.name}
              </span>
              <span className="text-white font-data tabular-nums">
                {formatDuration(Math.round(z.seconds / 60))}
              </span>
            </span>
          ))}
      </div>
    </div>
  );
}

/**
 * The numbers a ride or a run is actually judged by: power and pedalling for
 * the bike, cadence and grade-adjusted pace for the run.
 */
export function SportMetrics({ metrics }: { metrics: ActivityMetrics }) {
  const stats = metrics.kind === "ride" ? rideStats(metrics) : runStats(metrics);
  const peaks = metrics.kind === "ride" ? metrics.peakPower : [];
  const zones = metrics.kind === "ride" ? metrics.powerZones : null;
  if (stats.length === 0 && peaks.length === 0) return null;

  return (
    <div className="space-y-4">
      {stats.length > 0 && (
        <div>
          <h3 className="label mb-2">{metrics.kind === "ride" ? "Power & pedalling" : "Running form"}</h3>
          <SummaryStats stats={stats} />
        </div>
      )}
      {peaks.length > 0 && (
        <div>
          <h3 className="label mb-2">Peak power</h3>
          <div className="flex flex-wrap gap-2">
            {peaks.map((p) => (
              <span
                key={p.label}
                className="inline-flex h-8 items-center gap-2 px-3 rounded-lg border border-gray-700 bg-gray-800 text-[13px]"
              >
                <span className="text-gray-400">{p.label}</span>
                <span className="text-white font-data tabular-nums">{p.watts} W</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {zones && <PowerZones zones={zones} />}
    </div>
  );
}
