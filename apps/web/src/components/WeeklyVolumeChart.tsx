"use client";

import { useState } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { WeeklyVolume, type Discipline } from "@trihards/core";
import { DisciplineGlyph } from "./DisciplineGlyph";
import { formatSwimMetres } from "./distance";
import { axisStyle } from "./activity-detail/format";

interface Props {
  data: WeeklyVolume[];
}

// Colors come from the discipline CSS variables (defined in globals.css) so the
// chart always matches the badges, icons, and bars used elsewhere in both themes.
const DISCIPLINES = [
  { key: "Swim", color: "var(--swim)", glyph: "swim" },
  { key: "Ride", color: "var(--ride)", glyph: "ride" },
  { key: "Run", color: "var(--run)", glyph: "run" },
  { key: "Strength", color: "var(--strength)", glyph: "strength" },
] as const satisfies ReadonlyArray<{
  key: string;
  color: string;
  glyph: Discipline;
}>;

type DisciplineKey = (typeof DISCIPLINES)[number]["key"];

const GLYPH_BY_KEY: Record<DisciplineKey, Discipline> = {
  Swim: "swim",
  Ride: "ride",
  Run: "run",
  Strength: "strength",
};

function formatWeekLabel(weekStart: string): string {
  const d = new Date(weekStart);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatHours(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

interface ChartDatum {
  week: string;
  Run: number;
  Ride: number;
  Swim: number;
  Strength: number;
  runKm: number;
  rideKm: number;
  swimM: number;
}

function CustomTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{
    name: string;
    value: number;
    color: string;
    payload: ChartDatum;
  }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  const datum = payload[0].payload;
  const distances: Record<string, string> = {
    Run: `${datum.runKm.toFixed(1)} km`,
    Ride: `${datum.rideKm.toFixed(1)} km`,
    Swim: formatSwimMetres(datum.swimM),
  };
  const total = payload.reduce((sum, p) => sum + p.value, 0);
  return (
    <div className="bg-gray-800 border border-gray-700 rounded-lg p-3 text-sm shadow-lg">
      <p className="meta mb-2">Week of {label}</p>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2">
          <span style={{ color: p.color }} className="inline-flex">
            <DisciplineGlyph
              discipline={GLYPH_BY_KEY[p.name as DisciplineKey]}
              size={16}
            />
          </span>
          <span className="text-gray-400">{p.name}</span>
          <span className="text-white font-data tabular-nums">
            {formatHours(p.value)}
          </span>
          {distances[p.name] && <span className="meta">({distances[p.name]})</span>}
        </div>
      ))}
      <p className="text-gray-400 mt-2 pt-2 border-t border-gray-700">
        Total{" "}
        <span className="text-white font-data tabular-nums">{formatHours(total)}</span>
      </p>
    </div>
  );
}

export function WeeklyVolumeChart({ data }: Props) {
  const [enabled, setEnabled] = useState<Record<DisciplineKey, boolean>>({
    Swim: true,
    Ride: true,
    Run: true,
    Strength: true,
  });

  const toggle = (key: DisciplineKey) =>
    setEnabled((prev) => ({ ...prev, [key]: !prev[key] }));

  const chartData: ChartDatum[] = data.map((w) => ({
    week: formatWeekLabel(w.weekStart),
    Run: Math.round((w.runTime / 60) * 100) / 100,
    Ride: Math.round((w.rideTime / 60) * 100) / 100,
    Swim: Math.round((w.swimTime / 60) * 100) / 100,
    Strength: Math.round((w.strengthTime / 60) * 100) / 100,
    runKm: w.run,
    rideKm: w.ride,
    swimM: w.swim,
  }));

  const visible = DISCIPLINES.filter((d) => enabled[d.key]);
  const topKey = visible[visible.length - 1]?.key;

  return (
    <div>
      <ResponsiveContainer width="100%" height={240}>
        <BarChart
          data={chartData}
          margin={{ top: 0, right: 0, left: -10, bottom: 0 }}
        >
          <CartesianGrid
            stroke="var(--chart-grid)"
            vertical={false}
          />
          <XAxis
            dataKey="week"
            tick={axisStyle}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={axisStyle}
            axisLine={false}
            tickLine={false}
            unit="h"
          />
          <Tooltip
            content={<CustomTooltip />}
            cursor={{ fill: "var(--inset)", fillOpacity: 0.6 }}
          />
          {visible.map((d) => (
            <Bar
              key={d.key}
              dataKey={d.key}
              stackId="vol"
              fill={d.color}
              radius={d.key === topKey ? [2, 2, 0, 0] : undefined}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>

      {/* Legend that toggles its series. Quiet by design: a dot and the
          label, with a hidden series drawn as a hollow dot in muted text. */}
      <div className="flex justify-center gap-1 mt-3">
        {DISCIPLINES.map((d) => (
          <button
            type="button"
            key={d.key}
            onClick={() => toggle(d.key)}
            aria-pressed={enabled[d.key]}
            className={`h-8 px-2 rounded-lg text-[13px] transition-colors duration-150 ease-[var(--ease-out)] cursor-pointer inline-flex items-center gap-2 hover:bg-gray-800 ${
              enabled[d.key] ? "text-gray-300" : "text-gray-500"
            }`}
          >
            <span
              aria-hidden
              className="size-2 rounded-full border"
              style={{
                borderColor: d.color,
                background: enabled[d.key] ? d.color : "transparent",
              }}
            />
            {d.key}
          </button>
        ))}
      </div>
    </div>
  );
}
