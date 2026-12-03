import type { Discipline } from "@trihards/core";
import { DisciplineGlyph } from "../DisciplineGlyph";

// The one way a sport is named anywhere in the app: a quiet hairline tag whose
// only colour is the glyph. Feed cards, the activity list, the plan card and
// Next Up all use this, so a ride looks like a ride on every screen. Dense
// places with no room for the word (calendar chips, chart legends) show the
// same coloured glyph on its own.

/** The glyph colour per sport: the single place a workout carries its hue. */
export const DISCIPLINE_INK: Record<string, string> = {
  run: "text-[var(--run)]",
  ride: "text-[var(--ride)]",
  swim: "text-[var(--swim)]",
  strength: "text-[var(--strength)]",
  other: "text-gray-500",
};

const LABEL: Record<string, string> = {
  run: "Run",
  ride: "Ride",
  swim: "Swim",
  strength: "Strength",
  other: "Other",
};

interface Props {
  discipline: Discipline | "other";
  /** Overrides the default sport name, e.g. a session type. */
  label?: string;
  className?: string;
}

export function DisciplineTag({ discipline, label, className = "" }: Props) {
  return (
    <span className={`tag flex-shrink-0 gap-1.5 text-gray-300 ${className}`}>
      {discipline !== "other" && (
        <DisciplineGlyph
          discipline={discipline}
          size={14}
          className={`flex-shrink-0 ${DISCIPLINE_INK[discipline]}`}
        />
      )}
      {label ?? LABEL[discipline]}
    </span>
  );
}
