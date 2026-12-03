"use client";

import { useState } from "react";
import useSWR from "swr";
import { fetcher } from "@/lib/fetcher";
import {
  AthleteDetail,
  AthleteStats,
  AthleteZones,
} from "@trihards/core";
import type { PbSyncResult, PersonalBest } from "@/lib/personal-bests";
import { DisciplineGlyph } from "./DisciplineGlyph";
import type { Discipline } from "@trihards/core";
import { SectionLabel } from "./SectionLabel";

interface FitnessData {
  athlete: AthleteDetail | null;
  zones: AthleteZones | null;
  stats: AthleteStats | null;
  personalBests: PersonalBest[];
}

// Dedicated heart-rate zone ramp (see --zone-* in globals.css). Kept separate
// from the discipline colors so the Z1→Z5 scale reads as its own sequence and
// Z2 stays blue regardless of how ride/run/swim are themed. The colour sits in
// a small dot; the zone's name and bpm stay neutral text.
const ZONE_COLORS = [
  "bg-[var(--zone-1)]",
  "bg-[var(--zone-2)]",
  "bg-[var(--zone-3)]",
  "bg-[var(--zone-4)]",
  "bg-[var(--zone-5)]",
];

const ZONE_NAMES = ["Z1", "Z2", "Z3", "Z4", "Z5"];

function formatHours(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  return `${h}h`;
}

function formatKm(meters: number): string {
  return `${(meters / 1000).toFixed(0)}km`;
}

function formatPbTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// Render an ISO `YYYY-MM-DD` PB date as a compact, readable label like
// "12 Mar 2026". Parsed as a local date (no time component) so the day
// doesn't shift across timezones.
function formatPbDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// Build a caption describing the date range the PBs are drawn from. Returns a
// single date when all PBs share one day, otherwise an "earliest – latest"
// range. PB dates are ISO `YYYY-MM-DD` so lexical comparison matches chronology.
function formatPbRange(bests: PersonalBest[]): string | null {
  const dates = bests.flatMap((pb) => (pb.activityDate ? [pb.activityDate] : []));
  if (dates.length === 0) return null;
  let earliest = dates[0];
  let latest = dates[0];
  for (const d of dates) {
    if (d < earliest) earliest = d;
    if (d > latest) latest = d;
  }
  if (earliest === latest) return `Based on an activity from ${formatPbDate(earliest)}`;
  return `Based on activities from ${formatPbDate(earliest)} – ${formatPbDate(latest)}`;
}

export const FITNESS_KEY = "/api/fitness";

/**
 * `bodyStats={false}` drops the weight/FTP/W·kg chips, for the Profile page
 * where the thresholds card beside it already shows them.
 */
export function FitnessProfile({ bodyStats = true }: { bodyStats?: boolean } = {}) {
  // No refreshKey prop any more: Sync revalidates this key directly through
  // SWR's cache, so the parent no longer threads a counter down to force a
  // refetch.
  const { data, error, mutate } = useSWR<FitnessData>(FITNESS_KEY, fetcher, {
    revalidateOnFocus: false,
  });
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const currentYear = new Date().getFullYear();


  // Walks the year in batches: Strava exposes best efforts only per activity, so
  // one request can't cover a whole season's runs without blowing the API's
  // rate limit. The route reports how much is left and resumes from a stored
  // cursor, so this just keeps posting until it says done.
  async function syncYear() {
    // The button is disabled while syncing, but `disabled` only takes effect on
    // the render after setSyncing — a double-click inside one tick would start
    // two scan loops racing on the same server-side cursor.
    if (syncing) return;
    setSyncing(true);
    setSyncNote(null);
    let scanned = 0;
    try {
      for (;;) {
        const res = await fetch("/api/personal-bests/sync", { method: "POST" });
        if (!res.ok) throw new Error("sync failed");
        const batch = (await res.json()) as PbSyncResult;
        scanned += batch.processed;

        if (batch.rateLimited) {
          setSyncNote(
            `Strava's rate limit paused the scan after ${scanned} runs. Run it again in ~15 minutes to carry on from here.`,
          );
          break;
        }
        if (batch.done) {
          setSyncNote(scanned === 0 ? "Already up to date." : `Scanned ${scanned} runs.`);
          break;
        }
        // Defensive: a batch that reports neither progress nor completion would
        // otherwise spin this loop forever.
        if (batch.processed === 0) break;
        setSyncNote(`Scanned ${scanned} runs, ${batch.remaining} to go…`);
      }

    } catch {
      setSyncNote("Scan failed. Try again.");
    } finally {
      setSyncing(false);
      // New PBs land in the same payload this card renders.
      void mutate();
    }
  }

  if (error) {
    return (
      <div className="bg-gray-900 border border-gray-700 rounded-[14px] p-5">
        <p className="text-gray-500 text-sm">Could not load fitness profile.</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="bg-gray-900 border border-gray-700 rounded-[14px] p-5">
        <p className="text-gray-500 text-sm">Loading fitness profile…</p>
      </div>
    );
  }

  const { athlete, zones, stats, personalBests } = data;
  const hrZones = zones?.heart_rate?.zones ?? [];
  const wkg = athlete?.weight && athlete?.ftp ? athlete.ftp / athlete.weight : null;

  const profileStats: { label: string; value: string }[] = [];
  if (athlete?.weight) profileStats.push({ label: "Weight", value: `${athlete.weight}kg` });
  if (athlete?.ftp) profileStats.push({ label: "FTP", value: `${athlete.ftp}W` });
  if (wkg) profileStats.push({ label: "W/kg", value: wkg.toFixed(2) });

  return (
    <div className="bg-gray-900 border border-gray-700 rounded-[14px] p-5 space-y-4">
      <SectionLabel className="mb-0">Fitness profile</SectionLabel>

      {bodyStats && profileStats.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {profileStats.map((s) => (
            <span key={s.label} className="tag">
              <span className="text-gray-500">{s.label}</span>{" "}
              <span className="font-data text-white font-medium">{s.value}</span>
            </span>
          ))}
        </div>
      )}

      {hrZones.length > 0 && (
        <div>
          <h3 className="label mb-2">
            HR zones
          </h3>
          <div className="flex flex-wrap gap-2">
            {hrZones.map((z, i) => (
              <div key={`${z.min}-${z.max}`} className="tag text-gray-300">
                <span
                  className={`h-2 w-2 rounded-full ${ZONE_COLORS[i] ?? ZONE_COLORS[0]}`}
                  aria-hidden
                />
                <span className="font-medium">{ZONE_NAMES[i] ?? `Z${i + 1}`}</span>
                <span className="font-data">
                  {z.min}
                  {z.max === -1 ? "+" : `–${z.max}`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {stats && (
        <div>
          <h3 className="label mb-2">
            Season totals
          </h3>
          <div className="space-y-1 text-xs">
            <div className="meta grid grid-cols-[auto_1fr_1fr] gap-2">
              <span />
              <span className="text-right">4 wks</span>
              <span className="text-right">YTD</span>
            </div>
            {([
              ["Swim", "swim", stats.recent_swim_totals, stats.ytd_swim_totals, "text-cyan-400"],
              ["Ride", "ride", stats.recent_ride_totals, stats.ytd_ride_totals, "text-blue-400"],
              ["Run", "run", stats.recent_run_totals, stats.ytd_run_totals, "text-green-400"],
            ] as const).map(([label, discipline, recent, ytd, color]) => (
              <div key={label} className="grid grid-cols-[auto_1fr_1fr] gap-2">
                <span className="font-medium inline-flex items-center gap-2 text-gray-200">
                  <DisciplineGlyph discipline={discipline as Discipline} size={12} className={color} />
                  {label}
                </span>
                <span className="text-right font-data text-gray-300">
                  {formatKm(recent.distance)} · {formatHours(recent.moving_time)}
                </span>
                <span className="text-right font-data text-gray-300">
                  {formatKm(ytd.distance)} · {formatHours(ytd.moving_time)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between gap-2 mb-2">
          <h3 className="label flex items-center gap-2">
            Personal bests
            <span className="meta">{currentYear}</span>
          </h3>
          <button
            type="button"
            onClick={syncYear}
            disabled={syncing}
            className="btn btn-sm btn-secondary"
          >
            {syncing ? "Scanning…" : "Scan year"}
          </button>
        </div>
        {personalBests.length === 0 ? (
          <p className="text-gray-500 text-xs leading-snug">
            {`No bests recorded for ${currentYear} yet. Scan the year to read best efforts from every run you've logged since January.`}
          </p>
        ) : (
          <>
            <p className="text-gray-500 text-xs leading-snug mb-2">
              Your best efforts so far in {currentYear}
              {(() => {
                const range = formatPbRange(personalBests);
                return range ? <span className="block">{range}</span> : null;
              })()}
            </p>
            <div className="flex flex-wrap gap-2">
              {personalBests.map((pb) => (
                <div
                  key={pb.name}
                  title={`${pb.activityName} · ${pb.activityDate}`}
                  className="tag"
                >
                  <span className="text-gray-400">{pb.name}</span>{" "}
                  <span className="font-data text-white font-medium">{formatPbTime(pb.moving_time)}</span>
                </div>
              ))}
            </div>
          </>
        )}
        {syncNote && (
          <p className="text-gray-500 text-xs leading-snug mt-2">{syncNote}</p>
        )}
      </div>
    </div>
  );
}
