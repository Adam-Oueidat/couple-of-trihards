"use client";

import type { DragEvent } from "react";
import type { PlannedSession, StravaActivity } from "@trihards/core";
import type { CustomWorkout } from "@/lib/workouts";
import { DisciplineGlyph } from "../DisciplineGlyph";
import { sessionLabel } from "./session-label";
import { ActivityChip } from "./ActivityChip";
import {
  DISCIPLINE_GLYPH,
  PLAN_CHIP,
  SKIPPED_BADGE,
  SKIPPED_CHIP,
  type CalendarDayActions,
} from "./types";

export type DragPayload =
  | { kind: "plan"; sessionId: string; originalDate: string; currentDate: string }
  | { kind: "custom"; id: string; currentDate: string };

interface Props extends CalendarDayActions {
  weeks: Date[][];
  /**
   * The month on screen, whose days show at full strength while the leading
   * and trailing days of its neighbours are dimmed. Null shows every day at
   * full strength: the week view, where all seven days are the subject.
   */
  month: number | null;
  /** Taller cells, for the week view's single row. */
  tall?: boolean;
  today: string;
  toDateStr: (d: Date) => string;
  planByDate: Map<string, PlannedSession[]>;
  workoutsByDate: Map<string, CustomWorkout[]>;
  doneByDate: Map<string, Set<string>>;
  /** Recorded activities no planned session or custom workout accounts for. */
  unplannedByDate: Map<string, StravaActivity[]>;
  openActivity: (a: StravaActivity) => void;
  dragOverDate: string | null;
  draggingId: string | null;
  onDragStart: (e: DragEvent, payload: DragPayload) => void;
  endDrag: () => void;
  onDayDragOver: (e: DragEvent, dateStr: string) => void;
  onDayDragLeave: (dateStr: string) => void;
  onDayDrop: (e: DragEvent, dateStr: string) => void;
}

/**
 * The seven-column grid — desktop only. A month is several rows of it, a week
 * one taller row. All drag state and handlers stay with CalendarTab; this
 * renders them.
 */
export function MonthGrid({
  weeks,
  month,
  tall = false,
  today,
  toDateStr,
  planByDate,
  workoutsByDate,
  doneByDate,
  unplannedByDate,
  openActivity,
  dragOverDate,
  draggingId,
  onDragStart,
  endDrag,
  onDayDragOver,
  onDayDragLeave,
  onDayDrop,
  setForm,
  openSessionEditor,
  openWorkoutEditor,
  removeWorkout,
  resetMove,
}: Props) {
  return (
    <div className="hidden sm:block">
    <div className="grid grid-cols-7 gap-px text-center text-xs text-gray-500 mb-1">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
        <div key={d} className="py-1">
          {d}
        </div>
      ))}
    </div>

    <div className="space-y-px">
      {weeks.map((week, wi) => (
        <div key={wi} className="grid grid-cols-7 gap-px">
          {week.map((day) => {
            const dateStr = toDateStr(day);
            const inMonth = month === null || day.getMonth() === month;
            const isToday = dateStr === today;
            const isDropTarget = dragOverDate === dateStr;
            const sessions = planByDate.get(dateStr) ?? [];
            const custom = workoutsByDate.get(dateStr) ?? [];
            const done = doneByDate.get(dateStr);
            const unplanned = unplannedByDate.get(dateStr) ?? [];

            return (
              <div
                key={dateStr}
                onDragOver={(e) => onDayDragOver(e, dateStr)}
                onDragLeave={() => onDayDragLeave(dateStr)}
                onDrop={(e) => onDayDrop(e, dateStr)}
                className={`${tall ? "min-h-64" : "min-h-24"} p-1 rounded-md border group transition-colors ${
                  isDropTarget
                    ? "border-orange-500 bg-gray-800"
                    : isToday
                      ? "border-orange-500 bg-gray-950/40"
                      : "border-gray-700 bg-gray-950/40"
                } ${inMonth ? "" : "opacity-40"}`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span
                    className={`font-data text-xs px-0.5 ${
                      isToday ? "text-white font-medium" : "text-gray-500"
                    }`}
                  >
                    {day.getDate()}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        date: dateStr,
                        discipline: "swim",
                        name: "",
                        distanceKm: "",
                        durationMin: "",
                      })
                    }
                    title="Add workout"
                    className="text-gray-500 hover:text-white text-xs opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-[opacity,color] cursor-pointer px-1"
                  >
                    +
                  </button>
                </div>

                <div className="space-y-1">
                  {sessions.map((s) => {
                    const moved = s.movedFrom !== undefined;
                    const skipped = s.skipped === true;
                    const dragId = `plan:${s.id}`;
                    return (
                      <div
                        key={s.id}
                        draggable
                        role="button"
                        tabIndex={0}
                        onClick={() => openSessionEditor(s)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openSessionEditor(s);
                          }
                        }}
                        onDragStart={(e) =>
                          onDragStart(e, {
                            kind: "plan",
                            sessionId: s.id,
                            originalDate: s.originalDate,
                            currentDate: s.date,
                          })
                        }
                        onDragEnd={endDrag}
                        title={
                          `${sessionLabel(s)} (${s.type})` + (s.notes ? `\n${s.notes}` : "") +
                          (moved ? ` — moved from ${s.movedFrom}` : "") +
                          (skipped
                            ? `\nSkipped${s.skipReason ? `: ${s.skipReason}` : " (no reason given)"}`
                            : "") +
                          "\nClick to edit · Drag to reschedule"
                        }
                        className={`px-1 py-0.5 rounded border text-xs leading-tight flex items-center gap-1 cursor-pointer ${
                          skipped ? SKIPPED_CHIP : PLAN_CHIP
                        } ${
                          skipped
                            ? "line-through"
                            : done?.has(s.discipline) && s.date <= today
                              ? ""
                              : s.date < today
                                ? "opacity-50 line-through"
                                : ""
                        } ${draggingId === dragId ? "opacity-30" : ""} ${
                          moved ? "ring-1 ring-orange-500/40" : ""
                        }`}
                      >
                        <DisciplineGlyph
                          discipline={s.discipline}
                          size={12}
                          className={`flex-shrink-0 ${skipped ? "" : DISCIPLINE_GLYPH[s.discipline]}`}
                        />
                        <span className="line-clamp-2 min-w-0 flex-1 break-words">
                          {sessionLabel(s)}
                        </span>
                        {skipped && (
                          <span className={`${SKIPPED_BADGE} px-1 text-xs no-underline`}>
                            Skipped
                          </span>
                        )}
                        {moved && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              resetMove(s.id);
                            }}
                            title={`Reset to ${s.movedFrom}`}
                            className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:text-white transition-[opacity,color] cursor-pointer flex-shrink-0"
                          >
                            ↺
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {custom.map((w) => {
                    const dragId = `custom:${w.id}`;
                    return (
                      <div
                        key={w.id}
                        draggable
                        role="button"
                        tabIndex={0}
                        onClick={() => openWorkoutEditor(w)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openWorkoutEditor(w);
                          }
                        }}
                        onDragStart={(e) =>
                          onDragStart(e, {
                            kind: "custom",
                            id: w.id,
                            currentDate: w.date,
                          })
                        }
                        onDragEnd={endDrag}
                        title={`${w.name}${w.notes ? ` — ${w.notes}` : ""} (added by ${w.addedBy})\nClick to edit · Drag to reschedule`}
                        className={`px-1 py-0.5 rounded border text-xs leading-tight flex items-center gap-1 cursor-pointer ${PLAN_CHIP} ${draggingId === dragId ? "opacity-30" : ""}`}
                      >
                        <DisciplineGlyph
                          discipline={w.discipline}
                          size={12}
                          className={`flex-shrink-0 ${DISCIPLINE_GLYPH[w.discipline]}`}
                        />
                        <span className="line-clamp-2 min-w-0 flex-1 break-words">
                          {w.distanceKm
                            ? `${w.distanceKm}km `
                            : w.durationMin
                              ? `${w.durationMin}min `
                              : ""}
                          {w.name}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeWorkout(w.id);
                          }}
                          title="Remove"
                          className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 hover:text-white transition-[opacity,color] cursor-pointer flex-shrink-0"
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                  {unplanned.map((a) => (
                    <ActivityChip key={a.id} activity={a} onOpen={openActivity} size="grid" />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
    </div>
  );
}
