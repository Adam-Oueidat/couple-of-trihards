"use client";

import { getDiscipline, type StravaActivity } from "@trihards/core";
import { DisciplineGlyph } from "../DisciplineGlyph";
import { DISCIPLINE_INK } from "../workout/DisciplineTag";
import { formatActivityDistance } from "../distance";


/** "1,812 m" / "42.2 km" for a distance sport, the moving time otherwise. */
function measure(a: StravaActivity): string {
  if (a.distance > 0 && getDiscipline(a) !== "strength") return formatActivityDistance(a);
  return `${Math.round(a.moving_time / 60)} min`;
}

/**
 * A recorded activity the plan never asked for. Planned sessions are filled
 * chips with a coloured glyph (an intention); this is an outlined card with a
 * discipline stripe and a check (a fact) — the same language as the Activities list, so the two read
 * as the same object. Opens the activity on click.
 */
export function ActivityChip({
  activity,
  onOpen,
  size,
}: {
  activity: StravaActivity;
  onOpen: (a: StravaActivity) => void;
  size: "grid" | "agenda";
}) {
  const discipline = getDiscipline(activity);
  const grid = size === "grid";
  return (
    <button
      type="button"
      onClick={() => onOpen(activity)}
      title={`${activity.name} · ${measure(activity)}\nNot in the plan · click to open`}
      aria-label={`${activity.name}, ${measure(activity)}, not in the plan. Open activity`}
      className={`w-full min-w-0 flex items-center text-left cursor-pointer rounded border border-gray-700 bg-gray-900 text-gray-300 hover:bg-gray-800 hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-orange-500 ${
        grid ? "px-1 py-0.5 gap-1 text-xs leading-tight" : "flex-1 px-3 py-2 gap-2 rounded-lg text-xs leading-tight"
      }`}
    >
      <DisciplineGlyph
        discipline={discipline}
        size={12}
        className={`flex-shrink-0 ${DISCIPLINE_INK[discipline]}`}
      />
      <span className={grid ? "line-clamp-2 min-w-0 flex-1 break-words" : "truncate flex-1"}>
        <span className="font-data">{measure(activity)}</span> {activity.name}
      </span>
      <span aria-hidden className="flex-shrink-0 text-gray-500">
        ✓
      </span>
    </button>
  );
}
