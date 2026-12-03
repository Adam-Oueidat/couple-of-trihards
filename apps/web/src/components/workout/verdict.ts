/**
 * The one line of a saved coach analysis worth showing on a card.
 *
 * An analysis usually opens with a "**Verdict** — …" paragraph. When it does
 * not, the first paragraph is often only a title ("Zwift - Foundation,
 * 1 December"), which repeats the card's own heading and says nothing, so the
 * fallback is the first paragraph that reads as a sentence.
 */
export function verdictOf(text: string): string {
  const match = text.match(/\*\*Verdict\*\*\s*[—–:-]?\s*([\s\S]*?)(?:\n\s*\n|\n\*\*|$)/);
  if (match && clean(match[1] ?? "")) return clean(match[1] ?? "");
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const body = paragraphs.find((p) => !isTitle(p));
  return clean(body ?? "");
}

/** A heading, a fully bold line, or a short line with no sentence in it. */
function isTitle(paragraph: string): boolean {
  if (paragraph.includes("\n")) return false;
  if (/^#+\s/.test(paragraph)) return true;
  if (/^(\*\*|__).*(\*\*|__)$/.test(paragraph)) return true;
  return paragraph.length < 80 && !/[.!?]/.test(paragraph.replace(/\d\.\d/g, ""));
}

function clean(raw: string): string {
  return raw.replace(/\*\*|__|`|^#+\s*/gm, "").replace(/\s+/g, " ").trim();
}
