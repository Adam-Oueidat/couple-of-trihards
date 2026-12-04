"use client";

import type { StravaActivity } from "@trihards/core";
import { AgendaDayCard, type AgendaDay } from "./MobileAgenda";
import type { CalendarDayActions } from "./types";

interface Props extends CalendarDayActions {
  /** All seven days of the week, Monday first, rest days included. */
  days: AgendaDay[];
  today: string;
  openActivity: (a: StravaActivity) => void;
}

/**
 * The week view on a phone. Unlike the month agenda, which skips empty days,
 * a week lists every day: seven cards is short enough to scroll, and a rest
 * day is part of the week's shape.
 */
export function WeekAgenda({ days, today, openActivity, ...actions }: Props) {
  return (
    <ul className="space-y-2 sm:hidden">
      {days.map((day) => (
        <AgendaDayCard
          key={day.dateStr}
          day={day}
          today={today}
          openActivity={openActivity}
          {...actions}
        />
      ))}
    </ul>
  );
}
