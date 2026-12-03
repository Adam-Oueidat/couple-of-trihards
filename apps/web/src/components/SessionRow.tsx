import { formatDuration, type SessionWithStatus } from "@trihards/core";

// Locale and field order are carried over verbatim from the week list this was
// extracted from — the rows must keep formatting dates exactly as before.
const SESSION_DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  month: "short",
  day: "numeric",
});

export function formatSessionDate(date: string): string {
  return SESSION_DATE_FMT.format(new Date(date + "T12:00:00"));
}

export const STATUS_STYLES: Record<
  SessionWithStatus["status"],
  { label: string; cls: string }
> = {
  // `cls` colours the status dot inside a quiet .tag; the word carries the
  // meaning, the dot only reinforces it.
  completed: { label: "Done", cls: "bg-[var(--ok)]" },
  partial: { label: "Partial", cls: "bg-[var(--warn)]" },
  missed: { label: "Missed", cls: "bg-[var(--err)]" },
  // A hollow grey dot, not red: the athlete chose this one, so it must not
  // read like a failure sitting next to "Missed".
  skipped: { label: "Skipped", cls: "border border-gray-500 bg-transparent" },
  today: { label: "Today", cls: "bg-orange-500" },
  upcoming: { label: "Upcoming", cls: "bg-gray-600" },
};

/**
 * One graded session. Extracted from the week list so the "not done" view can
 * render identical rows — two hand-matched copies of this markup would drift,
 * and the status vocabulary (particularly missed vs skipped) is exactly the
 * thing that must stay consistent between the two places it appears.
 */
export function SessionRow({ session }: { session: SessionWithStatus }) {
  const style = STATUS_STYLES[session.status];
  return (
    <div className="flex items-center gap-4 p-3 rounded-lg border border-gray-700 bg-gray-950/50">
      <span className="tag w-24 flex-shrink-0 gap-2 text-gray-400">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.cls}`} aria-hidden />
        {style.label}
      </span>
      <div className="flex-1 min-w-0">
        <p
          className={`text-sm font-medium truncate ${
            session.status === "skipped" ? "text-gray-400 line-through" : "text-white"
          }`}
        >
          {session.name}
        </p>
        <p className="text-gray-500 text-xs mt-0.5">
          {formatSessionDate(session.date)} ·{" "}
          {session.isCustom
            ? session.discipline
            : `${session.discipline} · ${session.type.replace("_", " ")}`}
          {session.status === "skipped" && ` · ${session.skipReason ?? "no reason given"}`}
        </p>
      </div>
      <div className="text-right flex-shrink-0">
        <p className="font-data tabular-nums text-white text-sm">{sessionVolume(session)}</p>
      </div>
    </div>
  );
}

/** Done against planned, in whatever the session prescribes: km, else minutes. */
function sessionVolume(s: SessionWithStatus): string {
  if (s.km > 0) return s.actualKm !== undefined ? `${s.actualKm} / ${s.km} km` : `${s.km} km`;
  if (s.durationMin) {
    return s.actualMin !== undefined
      ? `${formatDuration(s.actualMin)} / ${formatDuration(s.durationMin)}`
      : formatDuration(s.durationMin);
  }
  return s.actualMin !== undefined ? formatDuration(s.actualMin) : "—";
}
