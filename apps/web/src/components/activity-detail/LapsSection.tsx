"use client";

import { useState } from "react";
import { getDiscipline, type DetailedActivity } from "@trihards/core";
import { formatLapDistance, formatSplitPace, formatTime } from "./format";
import { LapChart } from "./LapChart";

interface Props {
  laps: NonNullable<DetailedActivity["laps"]>;
  discipline: ReturnType<typeof getDiscipline>;
  isRide: boolean;
}

/**
 * Lap chart plus the collapsible per-lap table. `lapsOpen` lives here because
 * nothing outside this section reads it.
 */
export function LapsSection({ laps, discipline, isRide }: Props) {
  const [lapsOpen, setLapsOpen] = useState(false);
  // Only columns some lap actually has. Strava's run cadence is per leg.
  const showPower = laps.some((l) => l.average_watts);
  const showCadence = laps.some((l) => l.average_cadence);
  const cadenceOf = (c: number) => Math.round(discipline === "run" ? c * 2 : c);

  return (
      <div>
        <h3 className="label mb-2">Laps</h3>
        <LapChart laps={laps} discipline={discipline} />

        <button
          type="button"
          onClick={() => setLapsOpen((o) => !o)}
          aria-expanded={lapsOpen}
          className="btn btn-quiet btn-sm mt-2 -ml-2 gap-1.5"
        >
          <span
            className={`inline-block transition-transform duration-150 ease-[var(--ease-out)] ${lapsOpen ? "rotate-90" : ""}`}
            aria-hidden
          >
            ›
          </span>
          {lapsOpen ? "Hide" : "Show"} lap details
        </button>

        {lapsOpen && (
          <div className="mt-2 border border-gray-700 rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-800 text-gray-500 text-xs">
                  <th className="text-left px-3 py-2 font-medium">Lap</th>
                  <th className="text-left px-3 py-2 font-medium">Dist</th>
                  <th className="text-left px-3 py-2 font-medium">Time</th>
                  <th className="text-left px-3 py-2 font-medium">
                    {isRide ? "Speed" : "Pace"}
                  </th>
                  <th className="text-left px-3 py-2 font-medium hidden sm:table-cell">HR</th>
                  {showPower && (
                    <th className="text-left px-3 py-2 font-medium">Power</th>
                  )}
                  {showCadence && (
                    <th className="text-left px-3 py-2 font-medium hidden sm:table-cell">
                      {isRide ? "rpm" : "spm"}
                    </th>
                  )}
                  {!isRide && discipline !== "swim" && (
                    <th className="text-left px-3 py-2 font-medium hidden sm:table-cell">
                      Elev
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {laps.map((lap) => (
                  <tr key={lap.id} className="border-t border-gray-700 text-gray-300 font-data tabular-nums">
                    <td className="px-3 py-2">{lap.lap_index}</td>
                    <td className="px-3 py-2">
                      {formatLapDistance(lap.distance, discipline)}
                    </td>
                    <td className="px-3 py-2">{formatTime(lap.moving_time)}</td>
                    <td className="px-3 py-2">
                      {formatSplitPace(lap.average_speed, discipline)}
                    </td>
                    <td className="px-3 py-2 hidden sm:table-cell">
                      {lap.average_heartrate ? `${lap.average_heartrate.toFixed(0)} bpm` : "-"}
                    </td>
                    {showPower && (
                      <td className="px-3 py-2">
                        {lap.average_watts ? `${Math.round(lap.average_watts)} W` : "-"}
                      </td>
                    )}
                    {showCadence && (
                      <td className="px-3 py-2 hidden sm:table-cell">
                        {lap.average_cadence ? cadenceOf(lap.average_cadence) : "-"}
                      </td>
                    )}
                    {!isRide && discipline !== "swim" && (
                      <td className="px-3 py-2 hidden sm:table-cell">
                        {lap.total_elevation_gain
                          ? `${Math.round(lap.total_elevation_gain)} m`
                          : "-"}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
  );
}
