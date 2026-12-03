"use client";

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { TrainingLoadPoint } from "@trihards/core";
import { axisStyle } from "./activity-detail/format";

interface Props {
  data: TrainingLoadPoint[];
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function CustomTooltip({ active, payload, label }: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color: string }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-gray-800 border border-gray-700 rounded-lg p-3 text-sm shadow-lg">
      <p className="meta mb-2">{label}</p>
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

// Show every ~7th label to avoid crowding
function tickFormatter(value: string, index: number): string {
  return index % 7 === 0 ? formatDate(value) : "";
}

export function TrainingLoadChart({ data }: Props) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={{ top: 0, right: 0, left: -10, bottom: 0 }}>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={tickFormatter}
          tick={axisStyle}
          axisLine={false}
          tickLine={false}
        />
        <YAxis tick={axisStyle} axisLine={false} tickLine={false} />
        <Tooltip content={<CustomTooltip />} />
        <Legend
          wrapperStyle={{ paddingTop: "12px", fontSize: "12px" }}
          formatter={(value) => <span style={{ color: "var(--text-secondary)" }}>{value}</span>}
        />
        <ReferenceLine y={0} stroke="var(--text-faint)" />
        {/* Fitness leads in the accent; fatigue and form sit in neutral steps. */}
        <Line type="monotone" dataKey="ctl" name="Fitness (CTL)" stroke="var(--accent)" strokeWidth={2} dot={false} />
        <Line type="monotone" dataKey="atl" name="Fatigue (ATL)" stroke="var(--text-secondary)" strokeWidth={1.5} dot={false} />
        <Line type="monotone" dataKey="tsb" name="Form (TSB)" stroke="var(--text-faint)" strokeWidth={1.5} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}
