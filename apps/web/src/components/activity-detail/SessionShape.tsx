"use client";

import type { SessionShapeData } from "./zones";
import { zoneColor } from "./zones";

const H = 104;

/**
 * The session's shape, the first thing in the activity modal: the effort from
 * start to finish as bars, each in the colour of the zone it sat in. An easy
 * spin is a low blue band; intervals stand up in amber and red. Drawn as plain
 * SVG so it appears with the data rather than waiting on the chart library.
 *
 * On a ride the dashed line is the athlete's FTP, the same course marking the
 * feed draws at threshold.
 */
export function SessionShape({ shape, ftp }: { shape: SessionShapeData; ftp?: number | null }) {
  const { bars, min, max } = shape;
  const span = max - min || 1;
  const y = (v: number) => H - ((v - min) / span) * H;
  const title = shape.series === "power" ? "Power by zone" : "Heart rate by zone";
  const ftpY = shape.series === "power" && ftp ? y(ftp) : null;

  return (
    <figure>
      <figcaption className="label mb-2">{title}</figcaption>
      <div className="relative">
        <svg
          viewBox={`0 0 ${bars.length} ${H}`}
          preserveAspectRatio="none"
          className="block w-full"
          style={{ height: H }}
          role="img"
          aria-label={`${title}: ${shape.zones.map((z) => z.name).join(", ")}`}
        >
          {bars.map((b, i) =>
            b ? (
              <rect
                key={i}
                x={i + 0.1}
                width={0.8}
                y={y(b.value)}
                height={Math.max(H - y(b.value), 1)}
                fill={zoneColor(b.zone)}
              />
            ) : null,
          )}
          {ftpY !== null && (
            <line
              x1={0}
              x2={bars.length}
              y1={ftpY}
              y2={ftpY}
              stroke="var(--accent)"
              strokeWidth={1.5}
              strokeDasharray="6 4"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {ftpY !== null && ftp && (
          <span
            className="pointer-events-none absolute right-0 rounded-sm bg-gray-900 pl-1.5 font-data text-xs leading-4 text-orange-500"
            style={{ top: Math.max(ftpY - 18, 0) }}
          >
            FTP {ftp} W
          </span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <ul className="flex flex-wrap gap-x-3 gap-y-1">
          {shape.zones.map((z) => (
            <li key={z.zone} className="inline-flex items-center gap-1.5 text-xs leading-4 text-gray-400">
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ background: zoneColor(z.zone) }}
              />
              Z{z.zone} {z.name}
            </li>
          ))}
        </ul>
        {shape.totalKm > 0 && <span className="meta">{shape.totalKm.toFixed(1)} km</span>}
      </div>
    </figure>
  );
}
