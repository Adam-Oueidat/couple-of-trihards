import { intensityZone } from "@trihards/core";

/**
 * A static session drawn the way the Feed's Next Up profile draws one: blocks
 * on a time axis, coloured by zone, against the painted threshold line. The
 * landing page uses it so the first thing a new athlete sees is the shape the
 * app is built around. Decorative and server-rendered; WorkoutProfile is the
 * interactive version.
 */

/** Minutes and intensity (1 = threshold): warm-up, 4 × 4 min over, cool-down. */
const SESSION: Array<[min: number, intensity: number]> = [
  [10, 0.64],
  ...Array.from({ length: 4 }, (_, i): Array<[number, number]> =>
    i < 3 ? [[4, 1.06], [2, 0.55]] : [[4, 1.06]],
  ).flat(),
  [8, 0.6],
];

const W = 320;
const H = 96;
const Y_MAX = 1.3;
const GAP = 2;

export function ThresholdMotif({ caption }: { caption: string }) {
  const total = SESSION.reduce((s, [min]) => s + min, 0);
  const y = (intensity: number) => H - (intensity / Y_MAX) * H;
  const thresholdY = y(1);
  const blocks = SESSION.reduce<Array<{ x: number; w: number; intensity: number }>>(
    (out, [min, intensity]) => {
      const prev = out[out.length - 1];
      const x = prev ? prev.x + prev.w : 0;
      return [...out, { x, w: (min / total) * W, intensity }];
    },
    [],
  );

  return (
    <figure className="m-0">
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" aria-hidden>
          {blocks.map(({ x, w, intensity }, i) => {
            const x0 = x + GAP / 2;
            const x1 = x + w - GAP / 2;
            const top = y(intensity);
            const r = 1.5;
            return (
              <path
                key={i}
                d={`M${x0},${H} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x1 - r} Q${x1},${top} ${x1},${top + r} V${H} Z`}
                fill={`var(--zone-${intensityZone(intensity)})`}
                className="block-rise"
                style={{ animationDelay: `${120 + i * 55}ms` }}
              />
            );
          })}
          <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} stroke="var(--chart-grid)" />
          {/* The same painted line as WorkoutProfile: accent dashes on a halo. */}
          <line
            x1={0}
            x2={W}
            y1={thresholdY}
            y2={thresholdY}
            stroke="var(--card)"
            strokeOpacity={0.85}
            strokeWidth={5}
          />
          <line
            x1={0}
            x2={W}
            y1={thresholdY}
            y2={thresholdY}
            stroke="var(--accent)"
            strokeDasharray="9 5"
            strokeWidth={2}
          />
        </svg>
        {/* HTML, not SVG text, so the label keeps its size as the drawing scales. */}
        <span
          className="pointer-events-none absolute left-0 font-data text-[10px] uppercase tracking-wider text-orange-500"
          style={{ top: `calc(${((thresholdY / H) * 100).toFixed(1)}% - 16px)` }}
          aria-hidden
        >
          Threshold
        </span>
      </div>
      <figcaption className="mt-2 font-data text-[11px] text-gray-500">{caption}</figcaption>
    </figure>
  );
}
