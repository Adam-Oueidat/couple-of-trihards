"use client";

export const DEFAULT_SUGGESTIONS = [
  "How balanced is my training across the three disciplines?",
  "Am I at risk of overtraining right now?",
  "How should I structure next week based on my current form?",
];

/**
 * Sits at the bottom of the list, just above the composer, where the eye
 * already is when the panel opens: a label and the starters as quiet rows.
 */
export function EmptyState({
  suggestions,
  onPick,
}: {
  suggestions?: string[];
  onPick: (text: string) => void;
}) {
  const items = suggestions && suggestions.length > 0 ? suggestions : DEFAULT_SUGGESTIONS;
  return (
    <div className="mt-auto flex flex-col gap-2">
      <p className="label">Try asking</p>
      <ul className="flex flex-col gap-2">
        {items.map((s) => (
          <li key={s}>
            <button
              type="button"
              onClick={() => onPick(s)}
              className="w-full cursor-pointer rounded-lg border border-gray-700 px-3 py-2.5 text-left text-sm leading-5 text-gray-300 transition-colors duration-150 ease-[var(--ease-out)] hover:bg-gray-800 hover:text-white"
            >
              {s}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
