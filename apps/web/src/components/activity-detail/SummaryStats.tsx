"use client";

export interface SummaryStat {
  label: string;
  value: string;
}

/**
 * The metric grid at the top of the activity modal. Two columns on a phone:
 * three left about 70px a tile, which cut values like "6.42 km" down to
 * "6.42…". A value too long for its tile ("240 / 255 W (est.)") wraps at a
 * space rather than being truncated, since the number is the whole point.
 */
export function SummaryStats({ stats }: { stats: SummaryStat[] }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {stats.map((s) => (
        <div key={s.label} className="bg-gray-800 border border-gray-700 rounded-lg p-3">
          <p className="text-gray-500 text-xs">{s.label}</p>
          <p className="text-white font-data tabular-nums text-base sm:text-lg leading-6 mt-1 break-words">{s.value}</p>
        </div>
      ))}
    </div>
  );
}
