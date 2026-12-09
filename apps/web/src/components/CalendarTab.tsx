"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { StravaActivity } from "@trihards/core";
import { getDiscipline } from "@trihards/core";
import {
  applyPlanOverrides,
  planSessions as sessionsOfPlan,
  type PlannedSession,
  type TrainingPlan,
} from "@trihards/core";
import type { CustomWorkout } from "@/lib/workouts";
import type { PlanEdits } from "./usePlanEdits";
import {
  AddWorkoutModal,
  type AddFormState,
} from "./calendar/AddWorkoutModal";
import {
  EditWorkoutModal,
  type EditWorkoutFormState,
} from "./calendar/EditWorkoutModal";
import {
  EditSessionModal,
  type EditSessionFormState,
} from "./calendar/EditSessionModal";
import { MonthGrid, type DragPayload } from "./calendar/MonthGrid";
import { MobileAgenda, type AgendaDay } from "./calendar/MobileAgenda";
import { WeekAgenda } from "./calendar/WeekAgenda";
import { SubscribeModal } from "./calendar/SubscribeModal";
import { calendarDateString, type CalendarView } from "./calendar/calendar-prefs";

export type { CalendarView };

// Opened from an unplanned-activity chip; carries recharts, so it loads on click.
const ActivityDetailModal = dynamic(
  () => import("./ActivityDetailModal").then((m) => m.ActivityDetailModal),
  { ssr: false },
);

// Built once at module scope rather than per render: constructing an
// Intl formatter is the expensive part, and these options never vary.
// The locale stays pinned to en-US, so this is not a behaviour change.
const MONTH_TITLE_FMT = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
});

const DAY_MONTH_FMT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const DAY_MONTH_YEAR_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});


/** "30 Nov – 6 Dec 2026", or "1 – 7 Dec 2026" within one month. */
function weekTitle(start: Date): string {
  const end = addDays(start, 6);
  if (start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()) {
    return `${start.getDate()} – ${DAY_MONTH_YEAR_FMT.format(end)}`;
  }
  const head = start.getFullYear() === end.getFullYear()
    ? DAY_MONTH_FMT.format(start)
    : DAY_MONTH_YEAR_FMT.format(start);
  return `${head} – ${DAY_MONTH_YEAR_FMT.format(end)}`;
}

interface Props {
  activities: StravaActivity[];
  /**
   * The athlete's own plan, or null when they have not uploaded one. With no
   * plan the calendar shows only the workouts they added themselves — it never
   * borrows a plan from anywhere else.
   */
  plan: TrainingPlan | null;
  /**
   * Moved/hidden sessions and custom workouts, owned by the dashboard shell so
   * they outlive this component — the calendar unmounts on every tab switch,
   * and fetching them here on mount meant each visit painted the plan on its
   * original dates before snapping the moved sessions into place.
   */
  edits: PlanEdits;
  /**
   * Month or week, and a day inside the period on screen. Both are owned by
   * the dashboard shell for the same reason as `edits`: the calendar unmounts
   * on every tab switch, so state held here dropped back to this month each
   * time the athlete came back. The shell also saves them for the next
   * reload (see calendar-prefs).
   */
  view: CalendarView;
  onViewChange: (view: CalendarView) => void;
  viewDate: Date;
  onViewDateChange: (date: Date) => void;
}

const DRAG_MIME = "application/x-trihard";

const toDateStr = calendarDateString;

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

/** The Monday on or before `d`, at local midnight. Weeks run Monday to Sunday. */
function startOfWeek(d: Date): Date {
  const day = d.getDay();
  return addDays(d, -(day === 0 ? 6 : day - 1));
}

function monthGrid(year: number, month: number): Date[][] {
  const first = new Date(year, month, 1);
  const start = new Date(first);
  const day = start.getDay();
  start.setDate(start.getDate() - (day === 0 ? 6 : day - 1));

  const weeks: Date[][] = [];
  const cursor = new Date(start);
  while (cursor <= new Date(year, month + 1, 0) || weeks.length === 0) {
    const week: Date[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
  }
  return weeks;
}




export function CalendarTab({
  activities,
  plan,
  edits,
  view,
  onViewChange,
  viewDate,
  onViewDateChange: setViewDate,
}: Props) {
  const {
    overrides,
    workouts,
    setOverrides,
    setWorkouts,
    reloadOverrides: loadOverrides,
    reloadWorkouts: loadWorkouts,
  } = edits;
  const [form, setForm] = useState<AddFormState | null>(null);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const closeSubscribe = useCallback(() => setSubscribeOpen(false), []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragFadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editWorkoutForm, setEditWorkoutForm] = useState<EditWorkoutFormState | null>(null);
  const [editWorkoutSaving, setEditWorkoutSaving] = useState(false);
  const [editWorkoutError, setEditWorkoutError] = useState<string | null>(null);
  const [editSessionForm, setEditSessionForm] = useState<EditSessionFormState | null>(null);
  const [editSessionSaving, setEditSessionSaving] = useState(false);
  const [editSessionError, setEditSessionError] = useState<string | null>(null);
  const [openActivity, setOpenActivity] = useState<StravaActivity | null>(null);

  // Close any open modal on Escape.
  useEffect(() => {
    if (!form && !editWorkoutForm && !editSessionForm) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setForm(null);
        setEditWorkoutForm(null);
        setEditSessionForm(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [form, editWorkoutForm, editSessionForm]);

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const weeks = monthGrid(year, month);
  const today = toDateStr(new Date());
  const weekStart = startOfWeek(viewDate);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  // Whether the period on screen already holds today, which hides "Today".
  const now = new Date();
  const showingToday =
    view === "week"
      ? toDateStr(weekStart) === toDateStr(startOfWeek(now))
      : now.getFullYear() === year && now.getMonth() === month;

  function step(dir: -1 | 1) {
    setViewDate(view === "week" ? addDays(weekStart, 7 * dir) : new Date(year, month + dir, 1));
  }

  function switchView(next: CalendarView) {
    if (next === view) return;
    // Month to week lands on the week holding today when today is in the month
    // on screen, otherwise on the month's first week. Week to month keeps
    // viewDate as it is: it is a day of the week, so the month holds it.
    if (next === "week" && !showingToday) setViewDate(new Date(year, month, 1));
    if (next === "week" && showingToday) setViewDate(new Date());
    onViewChange(next);
  }

  // Apply overrides to plan sessions to get current scheduled dates
  const planSessions = useMemo(
    // planSessions gives every session its sport, whatever shape the plan came in.
    () => applyPlanOverrides(sessionsOfPlan(plan), overrides),
    [plan, overrides]
  );

  const planByDate = new Map<string, PlannedSession[]>();
  for (const s of planSessions) {
    if (s.hidden) continue;
    const list = planByDate.get(s.date) ?? [];
    list.push(s);
    planByDate.set(s.date, list);
  }

  const workoutsByDate = new Map<string, CustomWorkout[]>();
  for (const w of workouts) {
    const list = workoutsByDate.get(w.date) ?? [];
    list.push(w);
    workoutsByDate.set(w.date, list);
  }

  const doneByDate = new Map<string, Set<string>>();
  const activitiesByDate = new Map<string, StravaActivity[]>();
  for (const act of activities) {
    const day = act.start_date_local.split("T")[0];
    const set = doneByDate.get(day) ?? new Set();
    set.add(getDiscipline(act));
    doneByDate.set(day, set);
    const list = activitiesByDate.get(day) ?? [];
    list.push(act);
    activitiesByDate.set(day, list);
  }

  // Activities nothing on the calendar accounts for. Each planned session or
  // custom workout of a sport "claims" one recorded activity of that sport on
  // its day; whatever is left over was training the plan never asked for, and
  // gets a chip of its own instead of vanishing.
  const unplannedByDate = new Map<string, StravaActivity[]>();
  for (const [day, acts] of activitiesByDate) {
    const slots = new Map<string, number>();
    const claim = (discipline: string) => slots.set(discipline, (slots.get(discipline) ?? 0) + 1);
    for (const s of planByDate.get(day) ?? []) if (!s.skipped) claim(s.discipline);
    for (const w of workoutsByDate.get(day) ?? []) claim(w.discipline);
    const extra: StravaActivity[] = [];
    for (const act of acts.toSorted((a, b) => a.start_date_local.localeCompare(b.start_date_local))) {
      const d = getDiscipline(act);
      const left = slots.get(d) ?? 0;
      if (left > 0) slots.set(d, left - 1);
      else extra.push(act);
    }
    if (extra.length > 0) unplannedByDate.set(day, extra);
  }

  const dayOf = (d: Date): AgendaDay => {
    const dateStr = toDateStr(d);
    return {
      date: d,
      dateStr,
      sessions: planByDate.get(dateStr) ?? [],
      custom: workoutsByDate.get(dateStr) ?? [],
      done: doneByDate.get(dateStr),
      unplanned: unplannedByDate.get(dateStr) ?? [],
    };
  };

  // Mobile agenda source: the viewed month's days that are worth listing —
  // anything with a planned session or a custom workout, plus today so there
  // is always somewhere to add one. Below `sm` this replaces the 7-column
  // grid, which gives each day ~48px on a phone.
  const agendaDays = weeks
    .flat()
    .filter((d) => d.getMonth() === month)
    .map(dayOf)
    .filter(
      (d) =>
        d.sessions.length > 0 ||
        d.custom.length > 0 ||
        d.unplanned.length > 0 ||
        d.dateStr === today
    );

  // Seed date for the mobile "add workout" button: today when it falls in the
  // month on screen, otherwise the first of that month.
  const agendaDefaultDate =
    new Date().getFullYear() === year && new Date().getMonth() === month
      ? today
      : toDateStr(new Date(year, month, 1));

  async function submitWorkout() {
    if (!form || !form.name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/workouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: form.date,
          discipline: form.discipline,
          name: form.name.trim(),
          distanceKm: form.distanceKm ? Number(form.distanceKm) : undefined,
          durationMin: form.durationMin ? Number(form.durationMin) : undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Failed to save");
      }
      setForm(null);
      await loadWorkouts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function removeWorkout(id: string) {
    await fetch(`/api/workouts?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    await loadWorkouts();
  }

  // Drag-and-drop: rescheduling sessions and custom workouts
  function onDragStart(e: React.DragEvent, payload: DragPayload) {
    e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
    e.dataTransfer.effectAllowed = "move";
    const id =
      payload.kind === "plan" ? `plan:${payload.sessionId}` : `custom:${payload.id}`;
    // Fade the source chip on the next tick rather than right now. `dragstart`
    // is a discrete event, so React flushes this update synchronously inside
    // the event dispatch — which finishes before the browser snapshots the
    // element to build the drag image. Setting `opacity-30` here bakes the
    // fade into that snapshot, so the chip under the cursor is greyed out for
    // the whole drag and stays greyed through the browser's drop animation.
    // A timeout (not requestAnimationFrame — browsers throttle rAF while a
    // native drag holds the main thread) runs after the snapshot is taken, so
    // the chip you drag stays solid and only the one left behind fades.
    dragFadeTimer.current = setTimeout(() => {
      dragFadeTimer.current = null;
      setDraggingId(id);
    }, 0);
  }

  function endDrag() {
    if (dragFadeTimer.current !== null) {
      clearTimeout(dragFadeTimer.current);
      dragFadeTimer.current = null;
    }
    setDraggingId(null);
    setDragOverDate(null);
  }

  // Safety net for the fade: a successful drop re-renders the chip into a
  // different day cell, unmounting the node being dragged, and browsers never
  // fire `dragend` on a node that has left the DOM. Watching the window clears
  // the drag state however the drag ended — including drags whose chip
  // disappears for reasons this component did not initiate.
  useEffect(() => {
    if (!draggingId) return;
    const clear = () => endDrag();
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
    };
  }, [draggingId]);

  function onDayDragOver(e: React.DragEvent, dateStr: string) {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverDate !== dateStr) setDragOverDate(dateStr);
  }

  function onDayDragLeave(dateStr: string) {
    if (dragOverDate === dateStr) setDragOverDate(null);
  }

  async function onDayDrop(e: React.DragEvent, dateStr: string) {
    e.preventDefault();
    // Clear the drag state here rather than leaving it to onDragEnd: a
    // successful drop re-renders the chip into a different day cell, which
    // unmounts the element being dragged, and the browser never fires
    // `dragend` on a node that has left the DOM. Without this the chip stayed
    // stuck at opacity-30 — looking greyed out — until a later drag that
    // ended without a move let `dragend` through again.
    endDrag();
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (!raw) return;
    let payload: DragPayload;
    try {
      payload = JSON.parse(raw) as DragPayload;
    } catch {
      return;
    }
    if (payload.kind === "plan") {
      if (payload.currentDate === dateStr) return;
      // The API replaces the whole override row, so a move has to re-send
      // whatever else it already recorded — a rename, an edited distance, a
      // skip and its reason. Sending only the date would quietly undo them.
      const existing = overrides[payload.sessionId];
      // Optimistic update
      setOverrides((prev) => ({
        ...prev,
        [payload.sessionId]: {
          ...existing,
          sessionId: payload.sessionId,
          originalDate: payload.originalDate,
          newDate: dateStr,
          movedAt: new Date().toISOString(),
        },
      }));
      try {
        await fetch("/api/plan-overrides", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: payload.sessionId,
            originalDate: payload.originalDate,
            newDate: dateStr,
            reason: existing?.reason,
            name: existing?.name,
            type: existing?.type,
            km: existing?.km,
            durationMin: existing?.durationMin,
            skipped: existing?.skipped,
            skipReason: existing?.skipReason,
          }),
        });
        await loadOverrides();
      } catch {
        await loadOverrides();
      }
    } else if (payload.kind === "custom") {
      if (payload.currentDate === dateStr) return;
      // Optimistic update
      setWorkouts((prev) =>
        prev.map((w) => (w.id === payload.id ? { ...w, date: dateStr } : w))
      );
      try {
        await fetch("/api/workouts", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: payload.id, date: dateStr }),
        });
        await loadWorkouts();
      } catch {
        await loadWorkouts();
      }
    }
  }

  async function resetMove(sessionId: string) {
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
    await fetch(`/api/plan-overrides?sessionId=${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
    await loadOverrides();
  }

  // Custom workout edit modal
  function openWorkoutEditor(w: CustomWorkout) {
    setEditWorkoutForm({
      id: w.id,
      date: w.date,
      discipline: w.discipline,
      name: w.name,
      distanceKm: w.distanceKm != null ? String(w.distanceKm) : "",
      durationMin: w.durationMin != null ? String(w.durationMin) : "",
      notes: w.notes ?? undefined,
      addedBy: w.addedBy,
    });
    setEditWorkoutError(null);
  }

  async function saveWorkoutEdit() {
    if (!editWorkoutForm || !editWorkoutForm.name.trim()) return;
    setEditWorkoutSaving(true);
    setEditWorkoutError(null);
    try {
      const res = await fetch("/api/workouts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editWorkoutForm.id,
          date: editWorkoutForm.date,
          discipline: editWorkoutForm.discipline,
          name: editWorkoutForm.name.trim(),
          distanceKm: editWorkoutForm.distanceKm ? Number(editWorkoutForm.distanceKm) : null,
          durationMin: editWorkoutForm.durationMin ? Number(editWorkoutForm.durationMin) : null,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Failed to save");
      }
      setEditWorkoutForm(null);
      await loadWorkouts();
    } catch (err) {
      setEditWorkoutError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setEditWorkoutSaving(false);
    }
  }

  async function deleteWorkoutEdit() {
    if (!editWorkoutForm) return;
    setEditWorkoutSaving(true);
    try {
      await removeWorkout(editWorkoutForm.id);
      setEditWorkoutForm(null);
    } finally {
      setEditWorkoutSaving(false);
    }
  }

  // "Reset to plan" only means something when an override row exists for this
  // session — otherwise it is already exactly what the plan prescribes.
  const hasSessionEdits =
    editSessionForm !== null && overrides[editSessionForm.sessionId] !== undefined;

  // Plan session edit modal
  function openSessionEditor(s: PlannedSession) {
    // plan.sessions is the plan as stored, before applyPlanOverrides, so this
    // is the prescription rather than the athlete's current view of it.
    const planned = plan?.sessions.find((p) => p.id === s.id) ?? null;
    setEditSessionForm({
      sessionId: s.id,
      originalDate: s.originalDate,
      date: s.date,
      name: s.name,
      type: s.type,
      km: s.km,
      durationMin: s.durationMin ?? 0,
      discipline: s.discipline,
      notes: s.notes,
      skipped: s.skipped === true,
      skipReason: s.skipReason ?? "",
      base: planned
        ? { name: planned.name, type: planned.type, km: planned.km, durationMin: planned.durationMin }
        : null,
    });
    setEditSessionError(null);
  }

  async function saveSessionEdits() {
    if (!editSessionForm) return;
    const form = editSessionForm;
    const name = form.name.trim();
    if (name.length === 0) {
      setEditSessionError("Name cannot be empty.");
      return;
    }
    if (!Number.isFinite(form.km) || form.km < 0) {
      setEditSessionError("Distance must be a non-negative number.");
      return;
    }
    if (!Number.isFinite(form.durationMin) || form.durationMin < 0 || form.durationMin > 1000) {
      setEditSessionError("Duration must be between 0 and 1000 minutes.");
      return;
    }

    setEditSessionSaving(true);
    setEditSessionError(null);
    try {
      // Only send a field when it differs from the plan. Omitting it leaves the
      // column null, which means "follow the plan".
      const base = form.base;
      const res = await fetch("/api/plan-overrides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: form.sessionId,
          originalDate: form.originalDate,
          newDate: form.date,
          name: base && name === base.name ? undefined : name,
          type: base && form.type === base.type ? undefined : form.type,
          km: base && form.km === base.km ? undefined : form.km,
          durationMin:
            base && form.durationMin === (base.durationMin ?? 0) ? undefined : form.durationMin,
          skipped: form.skipped,
          skipReason: form.skipped ? form.skipReason : undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Failed to save");
      }
      setEditSessionForm(null);
      await loadOverrides();
    } catch (err) {
      setEditSessionError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setEditSessionSaving(false);
    }
  }

  // Drops the whole override row, returning the session to exactly what the
  // plan prescribes — date, name, type and distance together.
  async function resetSessionToPlan() {
    if (!editSessionForm) return;
    setEditSessionSaving(true);
    try {
      await resetMove(editSessionForm.sessionId);
      setEditSessionForm(null);
    } finally {
      setEditSessionSaving(false);
    }
  }

  async function hideSession() {
    if (!editSessionForm) return;
    setEditSessionSaving(true);
    setEditSessionError(null);
    try {
      const res = await fetch("/api/plan-overrides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: editSessionForm.sessionId,
          originalDate: editSessionForm.originalDate,
          newDate: editSessionForm.date,
          hidden: true,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Failed to remove");
      }
      setEditSessionForm(null);
      await loadOverrides();
    } catch (err) {
      setEditSessionError(err instanceof Error ? err.message : "Failed to remove");
    } finally {
      setEditSessionSaving(false);
    }
  }

  return (
    <div className="bg-gray-900 border border-gray-700 rounded-[14px] p-5 max-sm:p-4">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="mr-auto text-base font-medium text-white">
          Training calendar
        </h2>
        <div
          className="flex h-8 gap-0.5 rounded-lg border border-gray-700 bg-gray-900 p-0.5"
          role="tablist"
          aria-label="Calendar view"
        >
          {(
            [
              ["month", "Month"],
              ["week", "Week"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => switchView(key)}
              className={`cursor-pointer rounded-md px-3 text-[13px] font-medium transition-colors duration-150 ease-[var(--ease-out)] ${
                view === key ? "bg-gray-800 text-white" : "text-gray-400 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 max-sm:w-full">
          <button
            type="button"
            onClick={() => step(-1)}
            aria-label={view === "week" ? "Previous week" : "Previous month"}
            className="btn btn-sm btn-secondary max-sm:h-10"
          >
            ←
          </button>
          <span
            aria-live="polite"
            className="text-white font-medium text-sm w-44 max-sm:w-auto max-sm:flex-1 text-center"
          >
            {view === "week" ? weekTitle(weekStart) : MONTH_TITLE_FMT.format(viewDate)}
          </span>
          <button
            type="button"
            onClick={() => step(1)}
            aria-label={view === "week" ? "Next week" : "Next month"}
            className="btn btn-sm btn-secondary max-sm:h-10"
          >
            →
          </button>
          {/* Always rendered so the arrows never shift; disabled while the
              period on screen already holds today. */}
          <button
            type="button"
            onClick={() => setViewDate(new Date())}
            disabled={showingToday}
            className="btn btn-sm btn-quiet max-sm:h-10"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setSubscribeOpen(true)}
            className="btn btn-sm btn-quiet max-sm:h-10"
          >
            Subscribe
          </button>
        </div>
      </div>
      {subscribeOpen && <SubscribeModal onClose={closeSubscribe} />}

      {/* No plan of their own means no plan at all: say so, rather than let an
          empty week read as a week of rest. */}
      {!plan && (
        <div className="mb-4 rounded-lg border border-dashed border-gray-700 px-4 py-3">
          <p className="text-sm font-medium text-gray-300">No plan yet</p>
          <p className="mt-0.5 text-[13px] text-gray-500">
            Upload a plan on the Plan tab and its sessions land here, dated. Until then
            this shows only the workouts you add and the activities you record.
          </p>
        </div>
      )}

      {view === "week" ? (
        <>
          <MonthGrid
            weeks={[weekDays]}
            month={null}
            tall
            today={today}
            toDateStr={toDateStr}
            planByDate={planByDate}
            workoutsByDate={workoutsByDate}
            doneByDate={doneByDate}
            unplannedByDate={unplannedByDate}
            openActivity={setOpenActivity}
            dragOverDate={dragOverDate}
            draggingId={draggingId}
            onDragStart={onDragStart}
            endDrag={endDrag}
            onDayDragOver={onDayDragOver}
            onDayDragLeave={onDayDragLeave}
            onDayDrop={onDayDrop}
            setForm={setForm}
            openSessionEditor={openSessionEditor}
            openWorkoutEditor={openWorkoutEditor}
            removeWorkout={removeWorkout}
            resetMove={resetMove}
          />
          <WeekAgenda
            days={weekDays.map(dayOf)}
            today={today}
            openActivity={setOpenActivity}
            setForm={setForm}
            openSessionEditor={openSessionEditor}
            openWorkoutEditor={openWorkoutEditor}
            removeWorkout={removeWorkout}
            resetMove={resetMove}
          />
        </>
      ) : (
        <>
      {/* Month grid — desktop only. Left exactly as it was; below `sm` it is
          display:none and the agenda further down takes over. */}
      <MonthGrid
        weeks={weeks}
        month={month}
        today={today}
        toDateStr={toDateStr}
        planByDate={planByDate}
        workoutsByDate={workoutsByDate}
        doneByDate={doneByDate}
        unplannedByDate={unplannedByDate}
        openActivity={setOpenActivity}
        dragOverDate={dragOverDate}
        draggingId={draggingId}
        onDragStart={onDragStart}
        endDrag={endDrag}
        onDayDragOver={onDayDragOver}
        onDayDragLeave={onDayDragLeave}
        onDayDrop={onDayDrop}
        setForm={setForm}
        openSessionEditor={openSessionEditor}
        openWorkoutEditor={openWorkoutEditor}
        removeWorkout={removeWorkout}
        resetMove={resetMove}
      />

      {/* Mobile agenda -----------------------------------------------------
          Two things make the grid above unusable on a phone: each cell is
          ~48px wide, and both of its affordances are pointer-only — HTML5
          drag events have no touch equivalent, and Tailwind v4 gates `hover:`
          behind `@media (hover: hover)`, so the hover-revealed add/remove
          buttons never appear. This list shows the same data with explicit
          tap targets, and every action routes through the same editors. */}
      <MobileAgenda
        agendaDays={agendaDays}
        today={today}
        agendaDefaultDate={agendaDefaultDate}
        openActivity={setOpenActivity}
        setForm={setForm}
        openSessionEditor={openSessionEditor}
        openWorkoutEditor={openWorkoutEditor}
        removeWorkout={removeWorkout}
        resetMove={resetMove}
      />
        </>
      )}

      <p className="text-gray-500 text-xs leading-relaxed mt-4 hidden sm:block">
        Drag a session to move it, or click it to skip it. Your coach sees every change
      </p>
      <p className="text-gray-500 text-xs leading-relaxed mt-4 sm:hidden">
        Tap a session to move or skip it. Your coach sees every change
      </p>

      {openActivity && (
        <ActivityDetailModal activity={openActivity} onClose={() => setOpenActivity(null)} />
      )}

      {form && (
        <AddWorkoutModal
          form={form}
          setForm={setForm}
          saving={saving}
          error={error}
          onSubmit={submitWorkout}
        />
      )}

      {editWorkoutForm && (
        <EditWorkoutModal
          editWorkoutForm={editWorkoutForm}
          setEditWorkoutForm={setEditWorkoutForm}
          editWorkoutSaving={editWorkoutSaving}
          editWorkoutError={editWorkoutError}
          onSave={saveWorkoutEdit}
          onDelete={deleteWorkoutEdit}
        />
      )}

      {editSessionForm && (
        <EditSessionModal
          editSessionForm={editSessionForm}
          setEditSessionForm={setEditSessionForm}
          editSessionSaving={editSessionSaving}
          editSessionError={editSessionError}
          hasSessionEdits={hasSessionEdits}
          onSave={saveSessionEdits}
          onRemove={hideSession}
          onResetToPlan={resetSessionToPlan}
        />
      )}
    </div>
  );
}
