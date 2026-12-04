"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { refreshDashboard } from "@/app/dashboard/actions";
import { StravaActivity, WeeklyVolume } from "@trihards/core";
import type { SyncState } from "@/lib/strava";
import { TrainingLoadPoint, type BlockRecap, type RunThreshold, type PlanRecap, type QualityRecap, type TrainingPlan } from "@trihards/core";
import type { PlanSummary } from "@/lib/training-plans";
import type { PlanOverrideMap } from "@trihards/core";
import type { CustomWorkout } from "@/lib/workouts";
import { mutate } from "swr";
import { usePlanEdits } from "./usePlanEdits";
import { coachSuggestions } from "@/lib/coach-suggestions";

// recharts pulls in d3-scale/d3-shape/victory-vendor and roughly doubles the
// dashboard's first-load JS. Loading it on demand keeps it out of the initial
// bundle. ssr: false because ResponsiveContainer measures a real DOM node —
// server-rendering it produces a zero-width chart and a hydration mismatch.
// The placeholders match each chart's ResponsiveContainer height (240px) so
// deferring the load costs no layout shift.
//
// All three go through "./charts" rather than their own modules on purpose:
// same specifier, same chunk, one copy of recharts between them. Importing
// them from their own files brings a private copy of the library each. See the
// header comment in charts.tsx.
const ChartFallback = () => (
  <div className="h-[240px] w-full animate-pulse rounded-lg bg-black/5 dark:bg-white/5" />
);

const WeeklyVolumeChart = dynamic(
  () => import("./charts").then((m) => m.WeeklyVolumeChart),
  { ssr: false, loading: ChartFallback },
);
const TrainingLoadChart = dynamic(
  () => import("./charts").then((m) => m.TrainingLoadChart),
  { ssr: false, loading: ChartFallback },
);
import { ActivityList } from "./ActivityList";
import { OverviewHero } from "./OverviewHero";
import { TrainingRecap } from "./TrainingRecap";
import { FeedTab } from "./FeedTab";
import { SectionLabel } from "./SectionLabel";
// The coach panel is behind a button and nobody sees it on first paint, but it
// used to be imported statically AND mounted on every load — so its JS sat in
// the initial bundle and its history fetch (/api/chat/history) ran on every
// dashboard render for a panel that was still hidden. Deferred on both counts:
// the code arrives with the first open, and so does the request.
const CoachChat = dynamic(() => import("./CoachChat").then((m) => m.CoachChat), {
  ssr: false,
});
// Only ever rendered on the plan tab. It shares the charts chunk with the two
// above, so an athlete who has been on Overview already has it.
const PlannedVsActual = dynamic(
  () => import("./charts").then((m) => m.PlannedVsActual),
  // No placeholder: it is the last thing on the plan tab and its height
  // depends on the plan, so a fixed grey block only read as a broken card.
  { ssr: false, loading: () => null },
);
import { CalendarTab } from "./CalendarTab";
import {
  calendarDateString,
  dateFromCalendarString,
  saveCalendarDate,
  saveCalendarView,
  type CalendarPrefs,
  type CalendarView,
} from "./calendar/calendar-prefs";
import { PlanSourceCard } from "./PlanSourceCard";
import { CreatePlanDialog } from "./plan-draft/CreatePlanDialog";
import { PlanDraftPanel } from "./plan-draft/PlanDraftPanel";
import { AdjustPanel } from "./plan-adjust/AdjustPanel";
import { GOALS_KEY } from "./GoalsCard";
import { FITNESS_KEY } from "./FitnessProfile";
import { ProfileTab } from "./ProfileTab";
import { ThemeToggle } from "./ThemeToggle";
import { pathForTab, tabFromPathname, TAB_TITLES, type Tab } from "./dashboard-tabs";

interface Props {
  athlete: { firstname: string; lastname: string; profile: string };
  activities: StravaActivity[];
  /**
   * Activities covering the whole plan, not just the display window. The plan
   * and calendar tabs grade sessions against same-day activities, so a plan
   * longer than the display window was grading its earliest weeks against
   * activities that had been sliced away — sessions the athlete really ran
   * showed as "missed".
   */
  planActivities: StravaActivity[];
  weeklyVolume: WeeklyVolume[];
  /** Current calendar week (resets Monday); zero-filled until trained in. */
  currentWeek: WeeklyVolume;
  trainingLoad: TrainingLoadPoint[];
  /**
   * The last six weeks condensed, and the athlete's last finished plan read
   * back to them. Both are computed on the server: the block compares against
   * the six weeks before it, which reach further back than the activities sent
   * down here, and the plan recap summarises the last FINISHED plan, which is
   * usually not the active one below.
   */
  blockRecap: BlockRecap;
  planRecap: PlanRecap | null;
  /** What the heart-rate and pace history say about training quality. */
  qualityRecap: QualityRecap;
  /** Unix-millis of the last real Strava sync; null before any data is cached. */
  syncedAt: number | null;
  /** How current the figures below are. "refreshing" means a sync is running
   *  after this response — normal, and not an error. "unreachable" means the
   *  last attempt failed. Either way the data shown is complete, just behind. */
  syncState: SyncState;
  /** This athlete's active plan, or null when they have not uploaded one. */
  trainingPlan: TrainingPlan | null;
  planSummary: PlanSummary | null;
  /** Moved/hidden plan sessions, keyed by session id. Seeds the client state. */
  planOverrides: PlanOverrideMap;
  /** Workouts the athlete (or the coach) added outside the plan. */
  customWorkouts: CustomWorkout[];
  isAdmin: boolean;
  /** Athlete-local YYYY-MM-DD, as the server resolved it. */
  today: string;
  /** Where the athlete left the calendar, read from cookies by the server. */
  calendarPrefs: CalendarPrefs;
  /** Same estimate the coach quotes; null when nothing recent sets it. */
  runThreshold: RunThreshold | null;
  /** Saved coach analyses, keyed by Strava activity id. */
  analyses: Record<number, string>;
}


const PRIMARY: { id: Tab; label: string }[] = [
  { id: "feed", label: "Feed" },
  { id: "plan", label: "Plan" },
  { id: "calendar", label: "Calendar" },
  { id: "activities", label: "Activities" },
  { id: "recap", label: "Recap" },
];


// How often, and for how long, the page re-asks the server while a background
// sync is running. A sync is a few seconds of Strava paging, so this covers a
// slow one several times over; past that the label stays put until the athlete
// reloads or presses Sync, rather than polling forever against a stuck sync.
const SYNC_POLL_MS = 4_000;
const SYNC_POLL_LIMIT = 15;

// "Synced …" label from a real sync timestamp (Unix millis). Only ever called
// from async callbacks (never during render), so Date.now() stays out of the
// render path. Goes up to days because the timestamp is the persisted last sync,
// which can be arbitrarily old across plain refreshes.
function formatAgo(syncedAt: number): string {
  const secs = Math.max(0, Math.round((Date.now() - syncedAt) / 1000));
  if (secs < 45) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

// Two arrows chasing round a circle, drawn like the ThemeToggle glyphs. Turns
// while a sync runs, unless the athlete asked for reduced motion.
function SyncGlyph({ spinning }: { spinning: boolean }) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={spinning ? "motion-safe:animate-spin" : undefined}
    >
      <path d="M13.5 8A5.5 5.5 0 0 1 3.6 11.3M2.5 8a5.5 5.5 0 0 1 9.9-3.3" />
      <path d="M12.6 2.2v2.6H10M3.4 13.8v-2.6H6" />
    </svg>
  );
}

export function DashboardClient({ athlete, activities, planActivities, weeklyVolume, currentWeek, trainingLoad, blockRecap, planRecap, qualityRecap, syncedAt, syncState, trainingPlan, planSummary, planOverrides, customWorkouts, isAdmin, today, calendarPrefs, runThreshold, analyses }: Props) {
  // The page comes from the address, so a refresh, a bookmark or the Back
  // button lands where the athlete was. Switching pages pushes a new address
  // without a reload; Next.js keeps usePathname in step with pushState.
  const tab = tabFromPathname(usePathname());
  // The plan-upload dialog is opened from two places — the plan card itself
  // and "Upload your next plan" on a finished plan — so the shell owns it.
  const [uploadOpen, setUploadOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [coachOpen, setCoachOpen] = useState(false);
  // Latches on the first open and never clears: the panel still has to survive
  // tab switches and being closed again, so once mounted it stays mounted and
  // only its visibility changes — exactly as before. All that has moved is when
  // that first mount happens.
  const [coachMounted, setCoachMounted] = useState(false);
  // What was typed into the ask bar, handed to the coach panel to send.
  const [queued, setQueued] = useState<{ id: number; text: string } | null>(null);
  const [ask, setAsk] = useState("");
  // Phone only: the ask bar tucks away while the athlete scrolls down through
  // a page and comes back the moment they scroll up, so it never sits on top
  // of the card they are reading.
  const [askTucked, setAskTucked] = useState(false);
  const [askFocused, setAskFocused] = useState(false);
  useEffect(() => {
    let lastY = window.scrollY;
    function onScroll() {
      const y = window.scrollY;
      const dy = y - lastY;
      if (Math.abs(dy) < 8) return;
      setAskTucked(dy > 0 && y > 80);
      lastY = y;
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  // Typing in it, or holding a half-written question, keeps it in view.
  const askHidden = askTucked && !askFocused && ask.trim() === "";
  const [refreshKey, setRefreshKey] = useState(0);
  const [pending, startTransition] = useTransition();

  // Seeded from the server render, then swapped in place when the athlete
  // uploads or removes a plan, so the plan and calendar tabs update without a
  // round trip through the server component. Both are null when this athlete
  // has no plan of their own.
  const [plan, setPlan] = useState<{
    plan: TrainingPlan | null;
    summary: PlanSummary | null;
  }>(() => ({ plan: trainingPlan, summary: planSummary }));

  // Session moves and custom workouts live here rather than inside the tabs
  // that render them. Both tabs unmount when the athlete switches away, so
  // tab-local state was refetched from scratch on every visit — the calendar
  // remounted with no overrides, painted the plan on its original dates, then
  // jumped everything into place when the fetch landed. Held here (and seeded
  // by the server render) the data is already there on the first frame.
  // Revalidated when the athlete opens a tab that shows it, or hits Sync, so
  // workouts the coach wrote from chat still appear without a page reload.
  const edits = usePlanEdits(
    { overrides: planOverrides, workouts: customWorkouts },
    tab === "calendar" || tab === "plan" ? `${tab}:${refreshKey}` : null,
  );

  // Month or week on the calendar, and the period on screen, kept here so the
  // athlete comes back to where they left it after a tab switch, and saved to
  // cookies on every change so a reload comes back there too.
  const [calendarView, setCalendarView] = useState<CalendarView>(calendarPrefs.view);
  const [calendarDate, setCalendarDate] = useState(() =>
    calendarPrefs.date ? dateFromCalendarString(calendarPrefs.date) : new Date(),
  );
  function changeCalendarView(view: CalendarView) {
    setCalendarView(view);
    saveCalendarView(view);
  }
  function changeCalendarDate(date: Date) {
    setCalendarDate(date);
    saveCalendarDate(calendarDateString(date));
  }

  // Client-only "Synced …" clock, driven by the real last-sync timestamp
  // (syncedAt) rather than mount time — so a plain refresh keeps counting up
  // from the actual sync, and only a real Sync (which changes syncedAt) resets
  // it to "just now". Renders empty on the server / first paint (no hydration
  // mismatch); setState is only called from timer callbacks, never synchronously
  // in the effect body.
  const [agoLabel, setAgoLabel] = useState("");
  useEffect(() => {
    // No cached row yet → leave the label empty (its initial state); the strip
    // renders nothing until a real sync exists.
    if (syncedAt == null) return;
    const update = () => setAgoLabel(formatAgo(syncedAt));
    const soon = setTimeout(update, 0);
    const tick = setInterval(update, 60_000);
    return () => {
      clearTimeout(soon);
      clearInterval(tick);
    };
  }, [syncedAt]);

  // "refreshing" means the server answered with the previous sync and started
  // a new one after the response. That sync finishes on the server, where this
  // page cannot see it: syncState is a prop of a render that has already
  // happened, so without asking again the label read "Syncing…" until a manual
  // reload. Re-rendering the server component is what a reload did; this does
  // it in place. Once the server reports "fresh" or "unreachable" the prop
  // changes and the cleanup stops the timer.
  const router = useRouter();
  useEffect(() => {
    if (syncState !== "refreshing") return;
    let polls = 0;
    const timer = setInterval(() => {
      polls += 1;
      if (polls >= SYNC_POLL_LIMIT) clearInterval(timer);
      router.refresh();
    }, SYNC_POLL_MS);
    return () => clearInterval(timer);
  }, [syncState, router]);

  function refresh() {
    startTransition(async () => {
      try {
        await refreshDashboard();
        // Server Component data updates via revalidatePath. The client-fetched
        // cards revalidate through SWR's cache instead of a counter threaded
        // down as a prop: Goals and Fitness own their own keys, and bumping
        // refreshKey still re-keys the plan-edits hook.
        await Promise.all([mutate(GOALS_KEY), mutate(FITNESS_KEY)]);
        setRefreshKey((k) => k + 1);
      } catch {
        // Refresh failed (e.g. expired session); keep the current data rather
        // than throwing an unhandled rejection out of the transition.
      }
    });
  }

  const recentWeeks = weeklyVolume.slice(-8);
  const recentLoad = trainingLoad.slice(-60);

  function go(next: Tab) {
    if (next === tab) return;
    window.history.pushState(null, "", pathForTab(next));
    window.scrollTo(0, 0);
  }

  // The server sets the title for the page it rendered; this keeps it right
  // after client-side switches and Back/Forward.
  useEffect(() => {
    document.title = tab === "feed" ? "TriLog" : `${TAB_TITLES[tab]} · TriLog`;
  }, [tab]);

  // Where focus goes back to when the panel closes: the sidebar item, the ask
  // bar or the phone Coach tab, whichever opened it. Passed in rather than read
  // from document.activeElement because Safari does not focus a clicked button.
  const coachReturnFocus = useRef<HTMLElement | null>(null);
  const coachPanelRef = useRef<HTMLDivElement>(null);
  const askInputRef = useRef<HTMLInputElement>(null);

  function openCoach(text?: string, from?: HTMLElement | null) {
    if (!coachOpen) {
      coachReturnFocus.current =
        from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
    setCoachMounted(true);
    setCoachOpen(true);
    if (text) setQueued({ id: Date.now(), text });
  }

  // Closing hands focus back to the opener, but only when it was inside the
  // panel (now inert) or nowhere: an athlete who has already clicked into the
  // page behind the desktop panel keeps their place.
  const coachWasOpen = useRef(false);
  useEffect(() => {
    if (coachWasOpen.current && !coachOpen) {
      const active = document.activeElement;
      const target = coachReturnFocus.current;
      if (
        target?.isConnected &&
        (!active || active === document.body || coachPanelRef.current?.contains(active))
      ) {
        target.focus({ preventScroll: true });
      }
      coachReturnFocus.current = null;
    }
    coachWasOpen.current = coachOpen;
  }, [coachOpen]);

  // Esc closes the panel from inside it, or from nowhere in particular. Focus
  // elsewhere on the page (a dialog, a field) keeps Esc for itself.
  useEffect(() => {
    if (!coachOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const active = document.activeElement;
      if (!active || active === document.body || coachPanelRef.current?.contains(active)) {
        setCoachOpen(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [coachOpen]);

  // Below sm the panel is a full-screen sheet, so the page behind must not
  // scroll under it. From sm up it is a side panel and the page stays usable.
  useEffect(() => {
    if (!coachOpen) return;
    const phone = window.matchMedia("(max-width: 639.98px)");
    const body = document.body;
    const previous = body.style.overflow;
    const apply = () => {
      body.style.overflow = phone.matches ? "hidden" : previous;
    };
    apply();
    phone.addEventListener("change", apply);
    return () => {
      phone.removeEventListener("change", apply);
      body.style.overflow = previous;
    };
  }, [coachOpen]);

  const starterQuestions = useMemo(() => {
    let latest: StravaActivity | null = null;
    for (const a of activities) if (!latest || a.start_date > latest.start_date) latest = a;
    return coachSuggestions({
      today,
      plan: plan.plan ? { raceName: plan.plan.raceName, raceDate: plan.plan.raceDate } : null,
      tsb: trainingLoad.at(-1)?.tsb ?? null,
      latestActivity: latest,
    });
  }, [activities, today, plan.plan, trainingLoad]);

  // One row in a 220px sidebar (and between logo and avatar on a phone), so the
  // button is a fixed 32px icon and the label takes what is left: a long label
  // wraps inside its own box rather than pushing the button onto a new line.
  const syncStatus = (
    <div className="flex items-center gap-2">
      {agoLabel && (
        <span className="meta flex min-w-0 flex-1 items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${syncState === "unreachable" ? "bg-[var(--warn)]" : "bg-[var(--ok)]"}`}
            aria-hidden="true"
          />
          {syncState === "unreachable" ? (
            <span title="Strava could not be reached for the last sync. These are your previous sync's activities.">
              Strava unreachable
            </span>
          ) : syncState === "refreshing" ? (
            <span title="Showing your last sync while a fresh one runs in the background. This updates on its own when it finishes.">
              Syncing…
            </span>
          ) : (
            <span className="min-w-0">Synced {agoLabel}</span>
          )}
        </span>
      )}
      <button
        type="button"
        onClick={refresh}
        disabled={pending}
        aria-busy={pending}
        aria-label={pending ? "Syncing data from Strava" : "Sync data from Strava"}
        title={pending ? "Syncing from Strava…" : "Sync from Strava"}
        className="btn btn-secondary btn-sm ml-auto w-8 shrink-0 px-0"
      >
        <SyncGlyph spinning={pending} />
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-950 text-white md:grid md:grid-cols-[220px_minmax(0,1fr)]">
      {/* Sidebar: md and up. */}
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-gray-700 px-3 py-6 md:flex">
        <Link
          href="/dashboard"
          aria-label="TriLog, go to dashboard"
          className="mb-6 cursor-pointer rounded px-3 transition-opacity hover:opacity-80"
        >
          <span className="font-display text-2xl font-semibold uppercase leading-none text-white">
            Tri<span className="text-orange-500">Log</span>
          </span>
        </Link>

        <nav className="flex flex-col gap-0.5" aria-label="Main">
          {PRIMARY.map((item) => (
            <NavItem key={item.id} active={tab === item.id} onClick={() => go(item.id)}>
              {item.label}
            </NavItem>
          ))}
          <NavItem
            active={coachOpen}
            expanded={coachOpen}
            controls="coach-panel"
            onClick={(e) => (coachOpen ? setCoachOpen(false) : openCoach(undefined, e.currentTarget))}
          >
            Coach chat
          </NavItem>
        </nav>

        <div className="mt-auto space-y-3">
          <div className="px-3">{syncStatus}</div>
          <div className="flex items-center gap-2 border-t border-gray-700 pt-3">
            {/* The athlete's own page: thresholds, fitness, goals, account. */}
            <button
              type="button"
              onClick={() => go("profile")}
              aria-current={tab === "profile" ? "page" : undefined}
              className={`flex h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 text-left transition-colors ${
                tab === "profile" ? "bg-gray-800 text-white" : "text-gray-400 hover:bg-gray-800 hover:text-white"
              }`}
            >
              <Avatar athlete={athlete} size="sm" />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                {athlete.firstname} {athlete.lastname?.[0] ? `${athlete.lastname[0]}.` : ""}
              </span>
            </button>
            <ThemeToggle />
          </div>
        </div>
      </aside>

      <div className="min-w-0">
        {/* Phone header. */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-gray-700 bg-gray-950/95 px-4 py-3 backdrop-blur md:hidden">
          <Link href="/dashboard" aria-label="TriLog, go to dashboard" className="cursor-pointer">
            <span className="font-display text-xl font-semibold uppercase leading-none text-white">
              Tri<span className="text-orange-500">Log</span>
            </span>
          </Link>
          <div className="min-w-0 flex-1">{syncStatus}</div>
          <button
            type="button"
            onClick={() => go("profile")}
            aria-label="Profile"
            aria-current={tab === "profile" ? "page" : undefined}
            className="shrink-0 cursor-pointer rounded-full"
          >
            <Avatar athlete={athlete} size="sm" />
          </button>
        </header>

        {/* Bottom padding clears the phone tab bar plus the ask bar (and the
            home indicator), so the last card can always scroll fully into view. */}
        <main className="mx-auto max-w-[1080px] px-4 pb-[calc(9.5rem+env(safe-area-inset-bottom))] pt-6 md:px-8 md:pb-28 md:pt-8">
          {tab !== "feed" && (
            <h1 className="mb-6 font-display text-4xl font-semibold uppercase leading-none text-white">
              {TAB_TITLES[tab]}
            </h1>
          )}

          {tab === "feed" ? (
            <FeedTab
              activities={activities}
              weeklyVolume={weeklyVolume}
              currentWeek={currentWeek}
              trainingLoad={recentLoad}
              today={today}
              plan={plan.plan}
              overrides={edits.overrides}
              runThreshold={runThreshold}
              analyses={analyses}
              onUploadPlan={() => {
                go("plan");
                setUploadOpen(true);
              }}
              onShowActivities={() => go("activities")}
            />
          ) : tab === "plan" ? (
            <div className="space-y-6">
              {/* A draft the coach is writing, or has written, sits above the
                  current plan until it is saved or thrown away. */}
              <PlanDraftPanel
                onPlanChange={(next, summary) => setPlan({ plan: next, summary })}
                onStartOver={() => setCreateOpen(true)}
              />
              <PlanSourceCard
                plan={plan.plan}
                summary={plan.summary}
                onPlanChange={(next, summary) => setPlan({ plan: next, summary })}
                uploadOpen={uploadOpen}
                onUploadOpenChange={setUploadOpen}
                onCreate={() => setCreateOpen(true)}
              />
              {createOpen && <CreatePlanDialog onClose={() => setCreateOpen(false)} />}
              {plan.plan && <AdjustPanel onPlanChange={(next, summary) => setPlan({ plan: next, summary })} />}
              <PlannedVsActual
                activities={planActivities}
                plan={plan.plan}
                edits={edits}
                onUploadNew={() => setUploadOpen(true)}
              />
            </div>
          ) : tab === "calendar" ? (
            <CalendarTab
              activities={planActivities}
              plan={plan.plan}
              edits={edits}
              view={calendarView}
              onViewChange={changeCalendarView}
              viewDate={calendarDate}
              onViewDateChange={changeCalendarDate}
            />
          ) : tab === "activities" ? (
            <div className="rounded-[14px] border border-gray-700 bg-gray-900 p-5">
              <h2 className="label mb-4">Last 12 weeks</h2>
              <ActivityList activities={activities} sortable />
            </div>
          ) : tab === "recap" ? (
            <div className="space-y-6">
              <OverviewHero currentWeek={currentWeek} trainingLoad={recentLoad} />
              {/* Weekly volume is the chart of this tab and gets the width;
                  training load sits beside it as the narrower companion. */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
                <div className="rounded-[14px] border border-gray-700 bg-gray-900 p-5 lg:col-span-3">
                  <SectionLabel>Weekly volume</SectionLabel>
                  <WeeklyVolumeChart data={recentWeeks} />
                </div>
                <div className="rounded-[14px] border border-gray-700 bg-gray-900 p-5 lg:col-span-2">
                  <SectionLabel>Training load</SectionLabel>
                  <TrainingLoadChart data={recentLoad} />
                </div>
              </div>
              {/* Defaults to the six-week block view: the plan view is one
                  click away, and the plan page already carries the finished
                  plan's headline adherence. */}
              <TrainingRecap block={blockRecap} plan={planRecap} quality={qualityRecap} />
            </div>
          ) : (
            <ProfileTab athlete={athlete} runThreshold={runThreshold} isAdmin={isAdmin} />
          )}
        </main>

        {/* Ask bar: the way into the coach from every page. Typing and
            sending opens the panel with the question already asked. */}
        {/* On a phone the bar floats over the page, and the cards behind it
            showed around its edges and in the gap above the tab bar. A strip
            of page colour, fading out at the top, sits behind it instead. */}
        <div
          aria-hidden
          className={`pointer-events-none fixed inset-x-0 bottom-0 z-[19] h-[calc(156px+env(safe-area-inset-bottom))] transition-opacity duration-200 ease-[var(--ease-out)] motion-reduce:transition-none md:hidden ${
            coachOpen ? "hidden" : ""
          } ${askHidden ? "opacity-0" : ""}`}
          style={{ background: "linear-gradient(to top, var(--page) 78%, transparent)" }}
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const text = ask.trim();
            setAsk("");
            openCoach(text || undefined, askInputRef.current);
          }}
          className={`fixed inset-x-4 bottom-[calc(64px+env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-[1016px] items-center gap-2 rounded-[14px] border border-gray-700 bg-gray-900 py-2 pl-4 pr-2 shadow-lg shadow-black/20 transition-[translate,opacity] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none md:bottom-5 md:left-[calc(220px+2rem)] md:right-8 ${
            coachOpen ? "hidden" : ""
          } ${askHidden ? "max-md:pointer-events-none max-md:translate-y-[calc(100%+72px)] max-md:opacity-0" : ""}`}
        >
          <input
            ref={askInputRef}
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onFocus={() => setAskFocused(true)}
            onBlur={() => setAskFocused(false)}
            aria-label="Ask your coach"
            placeholder="Ask your coach"
            className="min-w-0 flex-1 bg-transparent text-base text-white placeholder-gray-500 focus:outline-none md:text-sm"
          />
          {/* Back into the conversation without having to ask something new.
              On a phone the Coach tab in the bar below does this instead. */}
          <button
            type="button"
            onClick={(e) => openCoach(undefined, e.currentTarget)}
            className="btn btn-secondary max-md:hidden"
          >
            Open chat
          </button>
          <button
            type="submit"
            className="btn btn-primary"
          >
            Ask
          </button>
        </form>
      </div>

      {/* Phone tab bar. */}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-gray-700 bg-gray-950/95 px-2 pb-[calc(env(safe-area-inset-bottom)+8px)] pt-2 backdrop-blur md:hidden"
      >
        {PRIMARY.map((item) => (
          <TabButton key={item.id} active={tab === item.id && !coachOpen} onClick={() => go(item.id)}>
            {item.label}
          </TabButton>
        ))}
        {/* The coach is a panel, not a page, but on a phone it earns a tab: the
            same entry the sidebar's "Coach chat" gives on desktop. */}
        <TabButton active={coachOpen} onClick={(e) => openCoach(undefined, e.currentTarget)}>
          Coach
        </TabButton>
      </nav>

      {/* Coach panel: mounted on the first open and kept mounted after, so the
          conversation survives page switches and closing the panel. Below sm
          it is a full-screen sheet over the tab bar, sized to the dynamic
          viewport and padded for the notch and home indicator; the wrapper
          flattens the chat card's own corners and border there. From sm up it
          is a 420px side panel with the page usable behind it. Closed, it is
          inert and invisible rather than unmounted, and the visibility
          transition lets it fade out before it goes. */}
      {coachMounted && (
        <div
          ref={coachPanelRef}
          id="coach-panel"
          role="complementary"
          aria-label="Coach"
          inert={!coachOpen}
          className={`fixed right-0 top-0 z-50 flex h-[100dvh] w-full flex-col overscroll-contain bg-gray-900 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] transition-[opacity,translate,visibility] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none sm:bottom-0 sm:h-auto sm:w-[420px] sm:bg-transparent sm:p-4 sm:pl-0 ${
            coachOpen
              ? "visible translate-x-0 opacity-100 starting:translate-x-2 starting:opacity-0"
              : "pointer-events-none invisible translate-x-2 opacity-0"
          }`}
        >
          <div className="min-h-0 flex-1 max-sm:[&>div]:rounded-none max-sm:[&>div]:border-0 sm:rounded-2xl sm:shadow-[0_8px_24px_rgba(0,0,0,0.06)] sm:dark:shadow-none">
            <CoachChat
              queued={queued}
              open={coachOpen}
              suggestions={starterQuestions}
              onClose={() => setCoachOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function NavItem({
  active,
  expanded,
  controls,
  onClick,
  children,
}: {
  active: boolean;
  /** Set for an item that toggles a panel rather than opening a page. */
  expanded?: boolean;
  controls?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  const toggle = expanded !== undefined;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active && !toggle ? "page" : undefined}
      aria-expanded={toggle ? expanded : undefined}
      aria-controls={toggle ? controls : undefined}
      className={`relative flex h-9 w-full cursor-pointer items-center rounded-lg px-3 text-left text-sm font-medium transition-colors ${
        active ? "bg-gray-800 text-white" : "text-gray-400 hover:bg-gray-800 hover:text-white"
      }`}
    >
      {/* Absolutely placed so the label never shifts when the row turns active. */}
      {active && (
        <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-sm bg-orange-500" aria-hidden />
      )}
      {children}
    </button>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-md px-1 py-1 text-xs font-medium transition-colors ${
        active ? "text-white" : "text-gray-500 hover:text-white"
      }`}
    >
      <span className={`h-1 w-6 rounded-sm ${active ? "bg-orange-500" : "bg-transparent"}`} aria-hidden />
      {children}
    </button>
  );
}

/** The athlete's Strava photo, or their initial when Strava has none. */
function Avatar({
  athlete,
  size,
}: {
  athlete: { firstname: string; profile: string };
  size: "sm";
}) {
  const box = size === "sm" ? "h-7 w-7 text-[13px]" : "";
  if (athlete.profile) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={athlete.profile} alt="" className={`${box} rounded-full border border-gray-700`} />;
  }
  return (
    <span
      className={`${box} flex shrink-0 items-center justify-center rounded-full border border-gray-700 bg-gray-800 font-medium text-white`}
      aria-hidden
    >
      {athlete.firstname[0]?.toUpperCase()}
    </span>
  );
}
