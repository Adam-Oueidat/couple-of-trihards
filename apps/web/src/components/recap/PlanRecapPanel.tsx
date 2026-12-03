"use client";

import {
  adherencePct,
  readPlan,
  typeLabel,
  type PlanRecap,
} from "@trihards/core";
import { MeterBar, Reads, Readout, Rule } from "./parts";

const DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/**
 * The four grades a session can end on, in the order the ribbon stacks them:
 * best outcome first, so the bar reads left to right as the plan degrading.
 * Colours are the app's status tokens, never the discipline hues — a green bar
 * here means "done", not "run".
 */
const GRADES = [
  { key: "completed", label: "Done", color: "var(--ok)" },
  { key: "partial", label: "Partial", color: "var(--warn)" },
  { key: "missed", label: "Missed", color: "var(--err)" },
  { key: "skipped", label: "Skipped", color: "var(--text-faint)" },
] as const;

export function PlanRecapPanel({ recap }: { recap: PlanRecap }) {
  const insights = readPlan(recap);
  const { adherence, fitness } = recap;
  const done = adherence.completed + adherence.partial;
  const rate = adherencePct(recap.adherence);
  const graded =
    adherence.completed + adherence.partial + adherence.missed + adherence.skipped;

  return (
    <div className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-lg font-medium leading-tight text-white">
            {recap.raceName || recap.name}
          </h3>
          <p className="meta mt-1">
            {DATE_FMT.format(new Date(`${recap.raceDate}T12:00:00`))} ·{" "}
            {recap.weeks}-week {recap.discipline} plan · {recap.name}
          </p>
        </div>
        <span className="tag">
          {recap.daysSinceRace === 1
            ? "Raced yesterday"
            : `Raced ${recap.daysSinceRace} days ago`}
        </span>
      </div>

      {/* The outcome, as one bar. Every session the plan prescribed is in here
          exactly once, so the widths are the plan and nothing is rounded away. */}
      <div className="mt-6 flex items-end justify-between gap-4">
        <div className="flex items-baseline gap-2">
          <span className="font-data text-4xl font-medium leading-none tabular-nums text-white">
            {done}
          </span>
          <span className="font-data text-2xl leading-none tabular-nums text-gray-500">
            / {adherence.total}
          </span>
          <span className="meta ml-1">
            sessions done
          </span>
        </div>
        <span className="font-data text-2xl leading-none tabular-nums text-gray-300">
          {rate}%
        </span>
      </div>

      {graded > 0 && (
        <div className="mt-3 flex h-2 w-full gap-0.5 overflow-hidden rounded-sm">
          {GRADES.map((grade) => {
            const count = adherence[grade.key];
            if (count === 0) return null;
            return (
              <div
                key={grade.key}
                className="h-full"
                style={{
                  width: `${(count / graded) * 100}%`,
                  background: grade.color,
                }}
                title={`${grade.label}: ${count}`}
              />
            );
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
        {GRADES.map((grade) => (
          <span
            key={grade.key}
            className="meta inline-flex items-center gap-1.5"
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: grade.color }}
              aria-hidden
            />
            {grade.label}
            <span className="text-gray-300">{adherence[grade.key]}</span>
          </span>
        ))}
      </div>

      <Rule className="my-6" />

      <div className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4">
        <Readout
          label="Distance"
          value={`${Math.round(adherence.actualKm)}`}
          unit={`/ ${Math.round(adherence.plannedKm)} km`}
          note={
            adherence.plannedKm > 0
              ? `${Math.round((adherence.actualKm / adherence.plannedKm) * 100)}% of the plan's volume`
              : undefined
          }
        />
        {/* Measured to the PEAK, not to the start line: a taper sheds fitness
            deliberately, so measuring the build against race week would report
            every good taper as a plan that wrecked the athlete. */}
        <Readout
          label="Fitness built"
          value={
            fitness
              ? `${fitness.ctlPeak >= fitness.ctlStart ? "+" : ""}${(fitness.ctlPeak - fitness.ctlStart).toFixed(0)}`
              : "—"
          }
          note={
            fitness
              ? `CTL ${fitness.ctlStart.toFixed(0)} → ${fitness.ctlPeak.toFixed(0)} at peak, ${fitness.ctlStartLine.toFixed(0)} on the line`
              : "no history for this plan"
          }
        />
        <Readout
          label="Peak fitness"
          value={fitness ? fitness.ctlPeak.toFixed(0) : "—"}
          note="the level your next block starts from"
        />
        {/* Labelled "start line", not "race day", because that is literally
            which day it is read from — the race's own load lands in race day
            and would report the damage the race did as the freshness the
            athlete brought to it. */}
        <Readout
          label="Form on the start line"
          value={
            fitness
              ? `${fitness.tsbStartLine > 0 ? "+" : ""}${fitness.tsbStartLine.toFixed(0)}`
              : "—"
          }
          note="above +10 is a taper that landed"
        />
      </div>

      {recap.byType.length > 0 && (
        <>
          <Rule className="my-6" />
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="label">Which sessions you kept</span>
            <span className="meta">
              done, partials included
            </span>
          </div>
          <div className="mt-4 space-y-3">
            {recap.byType.map((type) => {
              const typeRate = type.total > 0 ? type.done / type.total : 0;
              // Green when a session type was largely honoured, amber when it
              // was half-kept, red when it mostly did not happen. Same
              // vocabulary as the ribbon above, so one legend covers both.
              const color =
                typeRate >= 0.8
                  ? "var(--ok)"
                  : typeRate >= 0.5
                    ? "var(--warn)"
                    : "var(--err)";
              return (
                <div
                  key={type.type}
                  className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 max-sm:grid-cols-[72px_minmax(0,1fr)_auto]"
                >
                  <span className="text-[13px] font-medium text-gray-300">
                    {typeLabel(type.type)}
                  </span>
                  <MeterBar
                    fraction={typeRate}
                    color={color}
                    title={`${type.done} of ${type.total} done`}
                  />
                  <span className="meta">
                    {type.done}/{type.total}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}

      {insights.length > 0 && (
        <>
          <Rule className="my-6" />
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="label">What it says</span>
            <span className="meta">
              read from the figures above
            </span>
          </div>
          <Reads insights={insights} />
        </>
      )}
    </div>
  );
}
