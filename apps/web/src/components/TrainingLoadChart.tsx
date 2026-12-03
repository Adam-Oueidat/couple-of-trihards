"use client";

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { TrainingLoadPoint } from "@trihards/core";
import { axisStyle, shortDayMonth } from "./activity-detail/format";

interface Props {
  data: TrainingLoadPoint[];
}

function CustomTooltip({ active, payload, label }: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color: string }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-gray-800 border border-gray-700 rounded-lg p-3 text-sm shadow-sm">
      <p className="meta mb-2">{label ? shortDayMonth(label) : ""}</p>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2">
          <span aria-hidden className="size-2 rounded-full" style={{ background: p.color }} />
          <span className="text-gray-400">{p.name}</span>
          <span className="ml-auto pl-3 text-white font-data tabular-nums">{p.value}</span>
        </div>
      ))}
    </div>
  );
}

// Fitness leads in the accent; fatigue and form sit in neutral steps, and form
// is dashed so the two greys never have to be told apart by shade alone.
const SERIES = [
  { key: "ctl", name: "Fitness", color: "var(--accent)", width: 2, dash: undefined },
  { key: "atl", name: "Fatigue", color: "var(--text-secondary)", width: 1.5, dash: undefined },
  { key: "tsb", name: "Form", color: "var(--text-muted)", width: 1.5, dash: "4 3" },
] as const;

/** One label a fortnight, anchored on the newest day so "today" is always named. */
function fortnightTicks(data: TrainingLoadPoint[]): string[] {
  const ticks: string[] = [];
  for (let i = data.length - 1; i >= 0; i -= 14) ticks.unshift(data[i].date);
  return ticks;
}

export function TrainingLoadChart({ data }: Props) {
  return (
    <div>
      <ResponsiveContainer width="100%" height={240}>
        {/* Right margin: room for half of the last date label, which is
            centred on the final point and used to be cut off at the edge. */}
        <LineChart data={data} margin={{ top: 0, right: 20, left: -10, bottom: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis
            dataKey="date"
            ticks={fortnightTicks(data)}
            interval={0}
            tickFormatter={shortDayMonth}
            tick={axisStyle}
            axisLine={false}
            tickLine={false}
          />
          <YAxis tick={axisStyle} axisLine={false} tickLine={false} />
          <Tooltip content={<CustomTooltip />} />
          <ReferenceLine y={0} stroke="var(--text-faint)" />
          {SERIES.map((l) => (
            <Line
              key={l.key}
              type="monotone"
              dataKey={l.key}
              name={l.name}
              stroke={l.color}
              strokeWidth={l.width}
              strokeDasharray={l.dash}
              dot={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>

      {/* Each line's own stroke as its key, so the legend reads without colour. */}
      <div className="mt-3 flex h-8 flex-wrap items-center justify-center gap-x-4 text-[13px] text-gray-300">
        {SERIES.map((l) => (
          <span key={l.key} className="inline-flex items-center gap-2">
            <svg width="16" height="8" viewBox="0 0 16 8" aria-hidden>
              <line
                x1="0"
                x2="16"
                y1="4"
                y2="4"
                stroke={l.color}
                strokeWidth={l.width}
                strokeDasharray={l.dash}
              />
            </svg>
            {l.name}
          </span>
        ))}
      </div>
    </div>
  );
}
