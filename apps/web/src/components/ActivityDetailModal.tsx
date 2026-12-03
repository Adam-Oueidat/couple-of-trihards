"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import useSWR from "swr";
import { fetcher } from "@/lib/fetcher";
import { StravaActivity } from "@trihards/core";
import { getDiscipline, formatDuration, formatPace, activityDay } from "@trihards/core";

// Built once at module scope rather than per render: constructing an
// Intl formatter is the expensive part, and these options never vary.
// The locale stays pinned to en-US, so this is not a behaviour change.
const DETAIL_DATE_FMT = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  month: "long",
  day: "numeric",
});

interface Props {
  activity: StravaActivity;
  onClose: () => void;
}

import {
  buildChartPoints,
  formatTime,
  type DetailResponse,
} from "./activity-detail/format";
import { formatSwimMetres } from "./distance";
import { AnalysisPanel } from "./activity-detail/AnalysisPanel";
import {
  ActivityNote,
  activityNoteKey,
  noteChangedSinceAnalysis,
  type ActivityNoteResponse,
} from "./activity-detail/ActivityNote";
import { SummaryStats, type SummaryStat } from "./activity-detail/SummaryStats";
import { SessionShape } from "./activity-detail/SessionShape";
import { hrZoneOf, sessionShape, validHrFloors, zoneInk } from "./activity-detail/zones";
import { DisciplineGlyph } from "./DisciplineGlyph";
import { DISCIPLINE_INK } from "./workout/DisciplineTag";
import { SportMetrics } from "./activity-detail/SportMetrics";
import { LapsSection } from "./activity-detail/LapsSection";
import { SplitsSection } from "./activity-detail/SplitsSection";
import { RideSplitsSection } from "./activity-detail/RideSplitsSection";

// Imported through the shared charts chunk rather than directly, so the modal
// reuses the recharts copy the dashboard already loaded instead of pulling a
// second one into its own chunk. Resolves instantly for anyone who has been on
// the Overview tab; the modal is waiting on its own fetch either way.
const StreamCharts = dynamic(() => import("./charts").then((m) => m.StreamCharts), {
  ssr: false,
});


export function ActivityDetailModal({ activity, onClose }: Props) {
  const { data, error: loadError } = useSWR<DetailResponse>(
    `/api/activities/${activity.id}`,
    fetcher,
    { revalidateOnFocus: false },
  );
  const error = loadError ? "Could not load activity details" : null;
  // A saved analysis arrives with the detail payload; a streaming one replaces
  // it the moment runAnalysis starts. Deriving rather than seeding state in an
  // effect keeps the streaming value winning without an ordering dance.
  const [streamedAnalysis, setStreamedAnalysis] = useState<string | null>(null);
  const analysis = streamedAnalysis ?? data?.analysis?.text ?? null;
  const [analyzing, setAnalyzing] = useState(false);
  // The same key ActivityNote fetches and writes, so SWR shares one request and
  // a saved note shows up here at once. Only read for the "note changed" line.
  const { data: noteData, mutate: revalidateNote } = useSWR<ActivityNoteResponse>(
    activityNoteKey(activity.id),
    fetcher,
    { revalidateOnFocus: false },
  );

  async function runAnalysis() {
    if (analyzing) return;
    setAnalyzing(true);
    setStreamedAnalysis("");
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activityId: activity.id }),
      });
      if (!res.ok || !res.body) throw new Error(`Failed (${res.status})`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let text = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        setStreamedAnalysis(text);
      }
    } catch {
      setStreamedAnalysis("Analysis failed. Check that your Anthropic API key is configured, then try again.");
    } finally {
      setAnalyzing(false);
      // The analysis is saved before the stream closes, so this picks up the
      // new analysisAt and clears "your note changed since this analysis".
      void revalidateNote();
    }
  }
  const discipline = getDiscipline(activity);
  const isRide = discipline === "ride";


  useEffect(() => {
    const handler = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const detail = data?.activity;
  const points = data?.streams ? buildChartPoints(data.streams, discipline) : [];

  const laps = detail?.laps ?? [];
  const hasLaps = laps.length > 1;

  // Strength has no distance or pace; its tiles start at time.
  const hasDistance = discipline !== "strength" && activity.distance > 0;
  const ftp = data?.metrics?.kind === "ride" ? data.metrics.ftp : null;
  const hrFloors = validHrFloors(data?.hrZoneFloors) ? data.hrZoneFloors : null;
  const shape = sessionShape(points, { isRide, ftp, hrFloors });
  const hrInk = (bpm: number | undefined) =>
    hrFloors && bpm ? zoneInk(hrZoneOf(bpm, hrFloors)) : undefined;

  const stats: SummaryStat[] = [
    ...(hasDistance
      ? [
          {
            label: "Distance",
            value:
              discipline === "swim"
                ? formatSwimMetres(activity.distance)
                : `${(activity.distance / 1000).toFixed(2)} km`,
          },
        ]
      : []),
    { label: "Moving time", value: formatDuration(activity.moving_time / 60) },
    ...(hasDistance ? [{ label: isRide ? "Speed" : "Pace", value: formatPace(activity) }] : []),
    ...(detail?.calories
      ? [{ label: "Calories", value: `${Math.round(detail.calories)}` }]
      : []),
    ...(activity.total_elevation_gain > 0
      ? [{ label: "Elevation", value: `${Math.round(activity.total_elevation_gain)} m` }]
      : []),
    ...(activity.average_heartrate
      ? [
          {
            label: "Avg / max HR",
            value: `${activity.average_heartrate.toFixed(0)} / ${activity.max_heartrate?.toFixed(0) ?? "-"} bpm`,
            tones: [hrInk(activity.average_heartrate), hrInk(activity.max_heartrate)],
          },
        ]
      : []),
    ...(detail?.gear
      ? [{ label: "Gear", value: detail.gear.name, text: true }]
      : []),
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close activity details"
        onClick={onClose}
        className="absolute inset-0 bg-black/70 cursor-default"
      />
      <div className="relative bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-3xl max-h-[85vh] overflow-y-auto">
        <div className="sticky top-0 z-10 bg-gray-900 border-b border-gray-700 px-6 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-white font-medium text-lg leading-tight">
              <DisciplineGlyph
                discipline={discipline}
                size={18}
                className={`flex-shrink-0 ${DISCIPLINE_INK[discipline] ?? DISCIPLINE_INK.other}`}
              />
              <span className="min-w-0">{activity.name}</span>
            </h2>
            <p className="meta mt-1">
              {DETAIL_DATE_FMT.format(activityDay(activity.start_date_local))}
              {detail?.device_name ? ` · ${detail.device_name}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-secondary btn-sm flex-shrink-0"
          >
            Close
          </button>
        </div>

        <div className="p-6 space-y-6">
          {error && <p className="text-red-400 text-sm">{error}</p>}
          {!data && !error && (
            <p className="text-gray-500 text-sm">Loading details…</p>
          )}

          {detail?.description && (
            <p className="text-gray-300 text-sm whitespace-pre-wrap">
              {detail.description}
            </p>
          )}

          {shape && <SessionShape shape={shape} ftp={ftp} />}

          <SummaryStats stats={stats} lead />

          {data?.metrics && <SportMetrics metrics={data.metrics} />}

          <div className="space-y-4">
            <ActivityNote key={activity.id} activityId={activity.id} />
            <AnalysisPanel
              analysis={analysis}
              analyzing={analyzing}
              ready={Boolean(data)}
              onRun={runAnalysis}
              noteChanged={noteChangedSinceAnalysis(noteData)}
            />
          </div>

          <StreamCharts
            points={points}
            isRide={isRide}
            ftp={ftp}
          />

          {hasLaps && (
            <LapsSection laps={laps} discipline={discipline} isRide={isRide} />
          )}

          {data?.metrics?.kind === "ride" ? (
            data.metrics.splits.length > 1 && (
              <RideSplitsSection splits={data.metrics.splits} />
            )
          ) : (
            detail?.splits_metric &&
            detail.splits_metric.length > 1 && <SplitsSection splits={detail.splits_metric} />
          )}

          {detail?.best_efforts && detail.best_efforts.length > 0 && (
            <div>
              <h3 className="label mb-2">Best efforts</h3>
              <div className="flex flex-wrap gap-2">
                {detail.best_efforts.map((e) => (
                  <span
                    key={e.name}
                    className="inline-flex h-8 items-center gap-2 px-3 rounded-lg border border-gray-700 bg-gray-800 text-[13px]"
                  >
                    <span className="text-gray-400">{e.name}</span>
                    <span className="text-white font-data tabular-nums">{formatTime(e.moving_time)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
