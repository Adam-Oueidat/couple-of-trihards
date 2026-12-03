// Rounded pill styling per discipline, resolved through the palette tokens in
// globals.css (run=green, ride=blue, swim=cyan, strength=purple). Shared so the calendar, the
// plan card, and anything else that badges a discipline stay in step.
//
// Lives beside DisciplineGlyph rather than inside it: a module that exports
// both a component and plain values defeats React Fast Refresh, which can only
// hot-swap a module whose exports are all components.
export const DISCIPLINE_PILL: Record<string, string> = {
  run: "bg-green-500/15 text-green-400 border-green-500/30",
  ride: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  swim: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
  strength: "bg-purple-500/15 text-purple-400 border-purple-500/30",
};

// A thin left stripe in the discipline colour, for things that already happened
// (a recorded activity) rather than things planned. Paired with a neutral card
// surface so the colour marks the sport without flooding the whole row.
export const DISCIPLINE_STRIPE: Record<string, string> = {
  run: "border-l-green-500",
  ride: "border-l-blue-500",
  swim: "border-l-cyan-500",
  strength: "border-l-purple-500",
  other: "border-l-gray-600",
};
