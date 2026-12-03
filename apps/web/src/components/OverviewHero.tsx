"use client";

import {
  type Discipline,
  type WeeklyVolume,
  type TrainingLoadPoint,
  formatDuration,
} from "@trihards/core";
import { DisciplineGlyph } from "./DisciplineGlyph";
import { formatMetres } from "./distance";

// Built once at module scope rather than per render: constructing an
// Intl formatter is the expensive part, and these options never vary.
// The locale stays pinned to en-US, so this is not a behaviour change.
const WEEK_START_FMT = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  day: "numeric",
});

interface Props {
  currentWeek?: WeeklyVolume;
  /** Recent training-load series; the last point is "today". */
  trainingLoad: TrainingLoadPoint[];
}

// Form (TSB) is the headline an endurance athlete reads first: are my legs
// fresh or buried? We translate the raw balance into one plain word plus a
// tone, so the verdict carries meaning rather than decoration.
type Tone = "ok" | "accent" | "warn" | "err";

export function readForm(tsb: number): { word: string; note: string; tone: Tone } {
  if (tsb >= 15)
    return { word: "Tapered", note: "race-ready legs", tone: "ok" };
  if (tsb >= 5) return { word: "Fresh", note: "rested and ready", tone: "ok" };
  if (tsb >= -10)
    return { word: "Balanced", note: "holding steady", tone: "accent" };
  if (tsb >= -25)
    return { word: "Building", note: "productive fatigue", tone: "warn" };
  return { word: "Overreached", note: "ease off soon", tone: "err" };
}

export const TONE_VAR: Record<Tone, string> = {
  ok: "var(--ok)",
  accent: "var(--accent)",
  warn: "var(--warn)",
  err: "var(--err)",
};

// Gauge spans fatigued (−30) ↔ fresh (+30); clamp so outliers still sit
// inside the track.
const GAUGE_MIN = -30;
const GAUGE_MAX = 30;
export function gaugePercent(tsb: number): number {
  const clamped = Math.min(GAUGE_MAX, Math.max(GAUGE_MIN, tsb));
  return ((clamped - GAUGE_MIN) / (GAUGE_MAX - GAUGE_MIN)) * 100;
}

const TRIAD: Array<{
  discipline: Discipline;
  label: string;
  color: string;
  value: (w: WeeklyVolume) => string;
  /** Swims read in metres, like everywhere else in the dashboard. */
  unit: "km" | "m";
  time: (w: WeeklyVolume) => number;
}> = [
  {
    discipline: "swim",
    label: "Swim",
    color: "var(--swim)",
    value: (w) => formatMetres(w.swim),
    unit: "m",
    time: (w) => w.swimTime,
  },
  {
    discipline: "ride",
    label: "Ride",
    color: "var(--ride)",
    value: (w) => `${w.ride.toFixed(0)}`,
    unit: "km",
    time: (w) => w.rideTime,
  },
  {
    discipline: "run",
    label: "Run",
    color: "var(--run)",
    value: (w) => `${w.run.toFixed(1)}`,
    unit: "km",
    time: (w) => w.runTime,
  },
];

/**
 * The time split adds strength to the three legs: it has no km for the columns
 * above, but its hours are part of where the week went.
 */
const SPLIT: Array<{ label: string; color: string; time: (w: WeeklyVolume) => number }> = [
  ...TRIAD,
  { label: "Strength", color: "var(--strength)", time: (w) => w.strengthTime },
];

function weekLabel(weekStart?: string): string {
  if (!weekStart) return "";
  // Parse as a local date (append time) — `new Date("YYYY-MM-DD")` is UTC
  // midnight, which renders as the previous day in negative-offset timezones.
  return WEEK_START_FMT.format(new Date(`${weekStart}T00:00:00`));
}

export function OverviewHero({ currentWeek, trainingLoad }: Props) {
  const latest = trainingLoad[trainingLoad.length - 1];
  // Compare against roughly a week ago to read the fitness trajectory.
  const prior = trainingLoad[trainingLoad.length - 8] ?? trainingLoad[0];

  const tsb = latest?.tsb ?? 0;
  const form = readForm(tsb);
  const toneColor = TONE_VAR[form.tone];
  const markerLeft = gaugePercent(tsb);

  const ctlDelta = latest && prior ? latest.ctl - prior.ctl : 0;
  const trend = ctlDelta > 1 ? "rising" : ctlDelta < -1 ? "fading" : "steady";
  const trendArrow = ctlDelta > 1 ? "↑" : ctlDelta < -1 ? "↓" : "→";

  const totalTime = currentWeek
    ? SPLIT.reduce((sum, d) => sum + d.time(currentWeek), 0)
    : 0;

  return (
    <section className="hero-rise relative overflow-hidden rounded-[14px] border border-gray-700 bg-gray-900">

      <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* ---- Left: current form ---- */}
        <div className="p-6">
          <div className="flex items-baseline justify-between gap-3">
            <span className="label">Current form</span>
            {currentWeek && (
              <span className="meta">
                Week of {weekLabel(currentWeek.weekStart)}
              </span>
            )}
          </div>

          <div className="mt-3 flex items-end gap-4">
            <h2
              className="font-display font-semibold leading-none text-4xl sm:text-5xl"
              style={{ color: latest ? toneColor : "var(--text-faint)" }}
            >
              {latest ? form.word : "No data"}
            </h2>
          </div>
          <p className="mt-2 text-sm text-gray-500">
            {latest ? form.note : "Sync activities to read your form"}
          </p>

          {/* Form gauge: fatigued ↔ fresh */}
          <div className="mt-6">
            <div className="relative h-9">
              <div
                className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-sm"
                style={{ background: "var(--inset)" }}
              />
              {/* neutral centre tick */}
              <div
                className="absolute top-1/2 left-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2"
                style={{ background: "var(--text-faint)" }}
                aria-hidden
              />
              {latest && (
                // A full-width track shifted by (marker − 50)% of its own width,
                // so the travel from the centre animates transform, not `left`.
                <div
                  className="gauge-marker pointer-events-none absolute inset-0"
                  style={{ transform: `translateX(${markerLeft - 50}%)` }}
                >
                  <div
                    className="absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
                    style={{
                      background: toneColor,
                      borderColor: "var(--card)",
                    }}
                  />
                </div>
              )}
            </div>
            <div className="meta mt-1 flex justify-between">
              <span>Fatigued</span>
              <span>Fresh</span>
            </div>
          </div>

          {/* Form value + fitness trend */}
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 max-sm:gap-x-5 border-t border-gray-700 pt-4">
            <Readout label={<>Form<span className="max-sm:hidden"> · TSB</span></>}>
              <span style={{ color: latest ? toneColor : "var(--text-faint)" }}>
                {latest ? `${tsb > 0 ? "+" : ""}${tsb.toFixed(0)}` : "—"}
              </span>
            </Readout>
            <Readout label={<>Fitness<span className="max-sm:hidden"> · CTL</span></>}>
              <span className="text-gray-200">
                {latest ? latest.ctl.toFixed(0) : "—"}
              </span>
              {latest && (
                <span className="meta ml-2">
                  {trendArrow} {trend}
                </span>
              )}
            </Readout>
            <Readout label={<>Fatigue<span className="max-sm:hidden"> · ATL</span></>}>
              <span className="text-gray-200">
                {latest ? latest.atl.toFixed(0) : "—"}
              </span>
            </Readout>
          </div>
        </div>

        {/* ---- Right: this week's three disciplines ---- */}
        <div className="flex flex-col border-t border-gray-700 p-6 lg:border-l lg:border-t-0">
          <div className="flex items-baseline justify-between gap-3">
            <span className="label">This week</span>
            <span className="meta">
              {currentWeek ? formatDuration(totalTime) : "—"} total
            </span>
          </div>

          <div className="mt-4 grid grid-cols-3 divide-x divide-gray-700">
            {TRIAD.map((d, i) => (
              <div
                key={d.label}
                className={i === 0 ? "pr-4 max-sm:pr-2" : "px-4 max-sm:px-2 last:pr-0"}
              >
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-gray-400">
                  <span className="inline-flex" style={{ color: d.color }}>
                    <DisciplineGlyph discipline={d.discipline} size={16} />
                  </span>
                  {d.label}
                </div>
                <div className="mt-3 flex items-baseline gap-1">
                  <span className="font-data font-medium text-2xl sm:text-3xl leading-none tabular-nums text-white">
                    {currentWeek ? d.value(currentWeek) : "—"}
                  </span>
                  <span className="meta">{d.unit}</span>
                </div>
                <div className="meta mt-2">
                  {currentWeek ? formatDuration(d.time(currentWeek)) : ""}
                </div>
              </div>
            ))}
          </div>

          {/* Discipline balance — how this week's hours split across the
              three sports and strength. A triathlete reads this to spot a
              neglected leg. */}
          <div className="mt-auto pt-8">
            <span className="label">Time split</span>
            <div
              className="mt-2 flex h-2 w-full overflow-hidden rounded-sm"
              style={{ background: "var(--inset)" }}
            >
              {totalTime > 0 &&
                SPLIT.map((d) => {
                  const pct = (d.time(currentWeek!) / totalTime) * 100;
                  return (
                    <div
                      key={d.label}
                      style={{ width: `${pct}%`, background: d.color }}
                    />
                  );
                })}
            </div>
            <div className="meta mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {SPLIT.map((d) => (
                <span key={d.label} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className="size-2 rounded-full"
                    style={{ background: d.color }}
                  />
                  <span className="text-gray-400">{d.label}</span>
                  {totalTime > 0
                    ? `${Math.round((d.time(currentWeek!) / totalTime) * 100)}%`
                    : "—"}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Readout({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="meta">{label}</div>
      <div className="mt-1 font-data text-2xl font-medium leading-none tabular-nums">
        {children}
      </div>
    </div>
  );
}
