"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { StravaActivity } from "@trihards/core";
import { getDiscipline, formatDuration, formatPace, activityDay } from "@trihards/core";
// Rendered only after a row is clicked, and it carries three recharts charts.
// No loading placeholder: the modal is already conditional, so there is no
// layout to shift.
const ActivityDetailModal = dynamic(
  () => import("./ActivityDetailModal").then((m) => m.ActivityDetailModal),
  { ssr: false },
);
import { DisciplineGlyph } from "./DisciplineGlyph";
import { formatActivityDistance } from "./distance";
import { DISCIPLINE_STRIPE } from "./discipline-pill";

interface Props {
  activities: StravaActivity[];
  sortable?: boolean;
}

type SortKey = "date" | "distance" | "duration";

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "date", label: "Date" },
  { key: "distance", label: "Distance" },
  { key: "duration", label: "Duration" },
];

function sortValue(act: StravaActivity, key: SortKey): number {
  if (key === "distance") return act.distance;
  if (key === "duration") return act.moving_time;
  return new Date(act.start_date).getTime();
}

const DISCIPLINE_CONFIG = {
  run: {
    label: "Run",
    badge: "bg-green-500/15 text-green-400 border-green-500/30",
  },
  ride: {
    label: "Ride",
    badge: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  },
  swim: {
    label: "Swim",
    badge: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
  },
  strength: {
    label: "Strength",
    badge: "bg-purple-500/15 text-purple-400 border-purple-500/30",
  },
  other: {
    label: "Other",
    badge: "bg-gray-500/15 text-gray-400 border-gray-500/30",
  },
};


// Built once at module scope rather than per render: constructing an
// Intl formatter is the expensive part, and these options never vary.
// The locale stays pinned to en-US, so this is not a behaviour change.
const LIST_DATE_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
});

function formatDate(dateStr: string): string {
  return LIST_DATE_FMT.format(activityDay(dateStr));
}

export function ActivityList({ activities, sortable = false }: Props) {
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [descending, setDescending] = useState(true);
  const [selected, setSelected] = useState<StravaActivity | null>(null);

  if (activities.length === 0) {
    return <p className="text-gray-500 text-sm text-center py-8">No activities found</p>;
  }

  const sorted = sortable
    ? activities.toSorted((a, b) => {
        const diff = sortValue(a, sortKey) - sortValue(b, sortKey);
        return descending ? -diff : diff;
      })
    : activities;

  return (
    <div>
      {sortable && (
        <div className="flex items-center justify-end gap-2 mb-3">
          <span className="meta">Sort by</span>
          <div className="flex h-8 gap-0.5 rounded-lg border border-gray-700 bg-gray-900 p-0.5">
            {SORT_OPTIONS.map((opt) => (
              <button
                type="button"
                key={opt.key}
                onClick={() => setSortKey(opt.key)}
                aria-pressed={sortKey === opt.key}
                className={`px-3 rounded-md text-[13px] font-medium transition-colors duration-150 ease-[var(--ease-out)] cursor-pointer focus-visible:outline-2 focus-visible:outline-orange-500 ${
                  sortKey === opt.key
                    ? "bg-gray-800 text-white"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setDescending((d) => !d)}
            title={descending ? "Descending" : "Ascending"}
            aria-label={descending ? "Descending" : "Ascending"}
            className="btn btn-secondary btn-sm w-8 px-0"
          >
            {descending ? "↓" : "↑"}
          </button>
        </div>
      )}

      <div className="space-y-2">
        {sorted.map((act) => {
        const discipline = getDiscipline(act);
        const cfg = DISCIPLINE_CONFIG[discipline];
        return (
          <button
            type="button"
            key={act.id}
            onClick={() => setSelected(act)}
            className={`w-full text-left flex items-center gap-3 sm:gap-4 p-3 rounded-lg border border-gray-700 border-l-[3px] ${DISCIPLINE_STRIPE[discipline]} bg-gray-900 cursor-pointer hover:bg-gray-800 transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500`}
          >
            <span
              className={`flex-shrink-0 inline-flex h-6 items-center justify-center gap-1.5 px-2 text-xs font-medium rounded-md border ${cfg.badge}`}
            >
              <DisciplineGlyph discipline={discipline} size={14} />
              {cfg.label}
            </span>

            <div className="flex-1 min-w-0">
              <p className="text-white font-medium text-sm truncate">{act.name}</p>
              <p className="meta">{formatDate(act.start_date_local)}</p>
            </div>

            <div className="flex items-center gap-6 text-sm font-data tabular-nums flex-shrink-0">
              <div className="text-right">
                {/* Strength has no distance: its headline figure is time. */}
                <p className="text-white font-medium">
                  {discipline === "strength" ? formatDuration(act.moving_time / 60) : formatActivityDistance(act, 2)}
                </p>
                <p className="meta">{discipline === "strength" ? "time" : "distance"}</p>
              </div>
              {/* Strength already leads with its time and has no pace. */}
              {discipline !== "strength" && (
                <>
                  <div className="text-right hidden sm:block">
                    <p className="text-gray-300">
                      {formatDuration(act.moving_time / 60)}
                    </p>
                    <p className="meta">time</p>
                  </div>
                  <div className="text-right hidden md:block">
                    <p className="text-gray-300">{formatPace(act)}</p>
                    <p className="meta">pace</p>
                  </div>
                </>
              )}
              {act.average_heartrate && (
                <div className="text-right hidden lg:block">
                  <p className="text-gray-300">{act.average_heartrate.toFixed(0)} bpm</p>
                  <p className="meta">avg HR</p>
                </div>
              )}
            </div>
          </button>
        );
        })}
      </div>

      {selected && (
        <ActivityDetailModal
          activity={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
