"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { StravaActivity } from "@trihards/core";
import { getDiscipline, activityDay, formatDuration } from "@trihards/core";
// Rendered only after a row is clicked, and it carries three recharts charts.
// No loading placeholder: the modal is already conditional, so there is no
// layout to shift.
const ActivityDetailModal = dynamic(
  () => import("./ActivityDetailModal").then((m) => m.ActivityDetailModal),
  { ssr: false },
);
import { DisciplineTag, DISCIPLINE_INK } from "./workout/DisciplineTag";
import { DisciplineGlyph } from "./DisciplineGlyph";
import { ActivityStats } from "./workout/ActivityStats";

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

// Built once at module scope rather than per render: constructing an
// Intl formatter is the expensive part, and these options never vary.
// The locale stays pinned to en-US, so this is not a behaviour change.
const LIST_DATE_FMT = new Intl.DateTimeFormat("en-GB", {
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
          <span className="meta whitespace-nowrap max-sm:sr-only">Sort by</span>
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
        // On a phone the row has one figure column. Where that is the distance,
        // the time rides along on the date line so it is not lost.
        const timeOnDateLine = act.distance > 0 && discipline !== "strength";
        return (
          <button
            type="button"
            key={act.id}
            onClick={() => setSelected(act)}
            className="w-full text-left flex items-center gap-3 sm:gap-4 p-3 rounded-lg border border-gray-700 bg-gray-900 cursor-pointer hover:bg-gray-800 transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
          >
            {/* Fixed width so names start on one line down the list. A phone
                has no room for the tag's word, so the glyph stands alone and
                the name gets the space (and a second line if it needs one). */}
            <span className="hidden w-[92px] flex-shrink-0 sm:flex">
              <DisciplineTag discipline={discipline} />
            </span>
            <DisciplineGlyph
              discipline={discipline}
              size={16}
              className={`flex-shrink-0 sm:hidden ${DISCIPLINE_INK[discipline] ?? DISCIPLINE_INK.other}`}
            />

            <div className="flex-1 min-w-0">
              <p className="line-clamp-2 text-sm font-medium text-white sm:line-clamp-1">{act.name}</p>
              <p className="meta">
                {formatDate(act.start_date_local)}
                {timeOnDateLine && (
                  <span className="sm:hidden"> · {formatDuration(act.moving_time / 60)}</span>
                )}
              </p>
            </div>

            <ActivityStats activity={act} variant="columns" />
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
