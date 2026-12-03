import { formatDuration, formatPace, getDiscipline, type StravaActivity } from "@trihards/core";
import { formatActivityDistance } from "../distance";

// One set of figures for a recorded activity, in one order and one format:
// distance, time, pace (speed on a ride), average heart rate. The activity
// list sets them in labelled columns so rows compare down the page; a feed
// card runs the same figures inline.

interface Stat {
  label: string;
  value: string;
}

/** The figures an activity shows, in display order. */
export function activityStats(activity: StravaActivity): Stat[] {
  const discipline = getDiscipline(activity);
  const stats: Stat[] = [];
  if (activity.distance > 0 && discipline !== "strength") {
    stats.push({ label: "distance", value: formatActivityDistance(activity) });
  }
  stats.push({ label: "time", value: formatDuration(activity.moving_time / 60) });
  if (activity.distance > 0 && discipline !== "strength") {
    stats.push({ label: discipline === "ride" ? "speed" : "pace", value: formatPace(activity) });
  }
  if (activity.average_heartrate != null) {
    stats.push({ label: "avg HR", value: `${activity.average_heartrate.toFixed(0)} bpm` });
  }
  return stats;
}

// The list's four column slots, in order. Every row keeps every slot, so the
// figures line up down the page even when a row has no distance (strength) or
// no heart rate. As the row narrows, slots drop from the right; the row's
// headline figure (its first one) always stays.
const SLOTS: { labels: string[]; width: string; from: string }[] = [
  { labels: ["distance"], width: "w-[76px]", from: "" },
  { labels: ["time"], width: "w-[56px]", from: "sm:" },
  { labels: ["pace", "speed"], width: "w-[84px]", from: "md:" },
  { labels: ["avg HR"], width: "w-[64px]", from: "lg:" },
];

// Tailwind only sees whole class names, so the breakpoint variants are spelled out.
const SHOW_FROM: Record<string, string> = {
  "": "block",
  "sm:": "hidden sm:block",
  "md:": "hidden md:block",
  "lg:": "hidden lg:block",
};

export function ActivityStats({
  activity,
  variant,
}: {
  activity: StravaActivity;
  variant: "columns" | "inline";
}) {
  const stats = activityStats(activity);
  if (variant === "inline") {
    return (
      <div className="flex flex-wrap gap-x-5 gap-y-1 font-data text-[13px] tabular-nums text-gray-300">
        {stats.map((s) => (
          <span key={s.label} title={s.label}>
            {s.value}
          </span>
        ))}
      </div>
    );
  }
  const headline = stats[0]?.label;
  return (
    <div className="flex flex-shrink-0 items-center gap-4 font-data text-[13px] tabular-nums">
      {SLOTS.map((slot) => {
        const stat = stats.find((s) => slot.labels.includes(s.label));
        const isHeadline = stat?.label === headline;
        // An empty slot holds its width only where its column is showing.
        const visibility = isHeadline ? "block" : stat ? SHOW_FROM[slot.from] : SHOW_FROM[slot.from === "" ? "sm:" : slot.from];
        return (
          <div key={slot.labels[0]} className={`text-right ${slot.width} ${visibility}`}>
            {stat && (
              <>
                <p className={isHeadline ? "text-white" : "text-gray-300"}>{stat.value}</p>
                <p className="meta">{stat.label}</p>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
