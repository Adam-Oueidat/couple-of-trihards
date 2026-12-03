// Intensity zones for the activity modal: which zone a reading falls in, the
// colour that zone is drawn in, and the session's shape as zone-coloured bars.
// Pure, so it can be tested without a DOM.

import { POWER_ZONES } from "@trihards/core";
import type { ChartPoint } from "./format";

export const HR_ZONE_NAMES = ["Recovery", "Endurance", "Tempo", "Threshold", "VO2 max"] as const;

/** The CSS colour of a 1-based zone (five for heart rate, seven for power). */
export function zoneColor(zone: number): string {
  return `var(--zone-${Math.min(Math.max(Math.round(zone), 1), 7)})`;
}

/**
 * The same colour, pulled a step toward the text colour: zone colours are
 * tuned for bars and dots, and as type on the card a few of them (endurance
 * blue in dark, tempo green in light) fall just short of reading contrast.
 */
export function zoneInk(zone: number): string {
  return `color-mix(in oklab, ${zoneColor(zone)} 75%, var(--text-primary))`;
}

/** 1-7 on Coggan's scale. A reading exactly on a floor is the higher zone. */
export function powerZoneOf(watts: number, ftp: number): number {
  let zone = 1;
  for (let i = 1; i < POWER_ZONES.length; i++) {
    if (watts >= POWER_ZONES[i].floor * ftp) zone = i + 1;
  }
  return zone;
}

/** 1-5, from the lower bound of each zone. A reading on a floor is the higher zone. */
export function hrZoneOf(bpm: number, floors: readonly number[]): number {
  let zone = 1;
  for (let i = 1; i < Math.min(floors.length, 5); i++) {
    if (bpm >= floors[i]) zone = i + 1;
  }
  return zone;
}

/** Usable zone floors: five of them, rising, not the all-zero "unknown" model. */
export function validHrFloors(floors: readonly number[] | null | undefined): floors is number[] {
  return Array.isArray(floors) && floors.length >= 5 && floors[4] > 0;
}

export interface ShapeBar {
  value: number;
  zone: number;
}

export interface SessionShapeData {
  series: "power" | "hr";
  unit: "W" | "bpm";
  /** Equal slices of the session's distance, start to finish. Null where nothing was recorded. */
  bars: (ShapeBar | null)[];
  /** The bottom and top of the plotted range. */
  min: number;
  max: number;
  /** Zones that appear, lowest first, for the key under the chart. */
  zones: { zone: number; name: string }[];
  totalKm: number;
}

const MAX_BARS = 96;

/**
 * The session as zone-coloured bars. A ride with a power stream and an FTP is
 * drawn in power, the number it is trained by; anything else with heart rate
 * and known zones is drawn in heart rate. Null when neither can be zoned: a
 * shape with no zones would only be the grey chart further down, again.
 */
export function sessionShape(
  points: readonly ChartPoint[],
  opts: { isRide: boolean; ftp?: number | null; hrFloors?: readonly number[] | null },
): SessionShapeData | null {
  if (points.length < 8) return null;
  const ftp = opts.ftp && opts.ftp > 0 ? opts.ftp : null;
  const usePower = opts.isRide && ftp !== null && points.some((p) => (p.watts ?? 0) > 0);
  const useHr = !usePower && validHrFloors(opts.hrFloors) && points.some((p) => p.hr !== undefined);
  if (!usePower && !useHr) return null;

  const read = (p: ChartPoint) => (usePower ? p.watts : p.hr);
  const zoneOf = (v: number) =>
    usePower ? powerZoneOf(v, ftp as number) : hrZoneOf(v, opts.hrFloors as number[]);

  const count = Math.min(MAX_BARS, points.length);
  const bars: (ShapeBar | null)[] = [];
  for (let b = 0; b < count; b++) {
    const from = Math.floor((b * points.length) / count);
    const to = Math.max(from + 1, Math.floor(((b + 1) * points.length) / count));
    let sum = 0;
    let n = 0;
    for (let i = from; i < to; i++) {
      const v = read(points[i]);
      if (v === undefined) continue;
      sum += v;
      n++;
    }
    if (n === 0) {
      bars.push(null);
      continue;
    }
    const value = sum / n;
    bars.push({ value, zone: zoneOf(value) });
  }

  const values = bars.flatMap((b) => (b ? [b.value] : []));
  if (values.length === 0) return null;
  const hi = Math.max(...values);
  const lo = Math.min(...values);
  // Power is drawn from zero, since coasting is a real zero. Heart rate never
  // gets near zero, so its floor sits a little under the lowest reading and
  // the differences that matter keep their height.
  const min = usePower ? 0 : Math.max(0, lo - Math.max(8, (hi - lo) * 0.35));
  const max = Math.max(hi, usePower ? (ftp as number) : hi) * 1.04;

  const present = [...new Set(bars.flatMap((b) => (b ? [b.zone] : [])))].sort((a, b) => a - b);
  return {
    series: usePower ? "power" : "hr",
    unit: usePower ? "W" : "bpm",
    bars,
    min,
    max,
    zones: present.map((zone) => ({
      zone,
      name: usePower ? POWER_ZONES[zone - 1].name : HR_ZONE_NAMES[zone - 1],
    })),
    totalKm: points[points.length - 1].km,
  };
}
