// Pure pieces of the coach chat: the message model and the small decisions the
// panel makes about it. Kept free of React and the DOM so they can be tested.

export type Role = "user" | "assistant";

/**
 * - `sending`: in flight (a user turn awaiting its reply, or a reply streaming)
 * - `done`: delivered, or a reply that finished (or that the athlete stopped)
 * - `failed`: a user turn that never reached the coach
 * - `interrupted`: a reply whose stream died partway; the partial text is kept
 */
export type MessageStatus = "sending" | "done" | "failed" | "interrupted";

export interface ChatMessage {
  /** Stable key: never an array index, so retries and removals keep identity. */
  id: string;
  role: Role;
  content: string;
  status: MessageStatus;
  /** On a reply: the id of the user turn it answers, so a retry can drop both. */
  replyTo?: string;
}

let seq = 0;
/** Ids only need to be unique within the page, so a counter is enough. */
export function nextId(prefix = "m"): string {
  seq += 1;
  return `${prefix}${seq}`;
}

/** History rows from /api/chat/history become delivered messages. */
export function fromHistory(rows: ReadonlyArray<{ role: Role; content: string }>): ChatMessage[] {
  return rows.map((r) => ({ id: nextId("h"), role: r.role, content: r.content, status: "done" }));
}

/** A thread is resumed only if its last message was sent on today's local date. */
export function isSameLocalDay(lastMessageAt: number | null | undefined, now: Date): boolean {
  return (
    typeof lastMessageAt === "number" &&
    new Date(lastMessageAt * 1000).toDateString() === now.toDateString()
  );
}

export function updateMessage(
  messages: ChatMessage[],
  id: string,
  patch: Partial<Omit<ChatMessage, "id">>,
): ChatMessage[] {
  // Untouched messages keep their object identity, so memoised rows skip work.
  return messages.map((m) => (m.id === id ? { ...m, ...patch } : m));
}

/**
 * Settle a turn that did not finish normally.
 * - Athlete pressed Stop: whatever streamed is the reply. With nothing streamed
 *   the empty placeholder goes; the athlete's message counts as delivered.
 * - The request or stream failed: with no text yet, the athlete's message is
 *   marked as not delivered; with partial text, the reply is kept and marked
 *   interrupted. Either way a retry is offered.
 */
export function settleTurn(
  messages: ChatMessage[],
  userId: string,
  replyId: string,
  partial: string,
  outcome: "stopped" | "failed",
): ChatMessage[] {
  const hasText = partial.length > 0;
  if (outcome === "stopped") {
    const next = hasText
      ? updateMessage(messages, replyId, { content: partial, status: "done" })
      : messages.filter((m) => m.id !== replyId);
    return updateMessage(next, userId, { status: "done" });
  }
  if (hasText) {
    return updateMessage(
      updateMessage(messages, replyId, { content: partial, status: "interrupted" }),
      userId,
      { status: "done" },
    );
  }
  return updateMessage(
    messages.filter((m) => m.id !== replyId),
    userId,
    { status: "failed" },
  );
}

/**
 * What to resend when the athlete hits Retry on message `id`, and the thread
 * without the failed turn (the resend appends it again at the end).
 */
export function prepareRetry(
  messages: ChatMessage[],
  id: string,
): { text: string; messages: ChatMessage[] } | null {
  const target = messages.find((m) => m.id === id);
  if (!target) return null;
  if (target.role === "user" && target.status === "failed") {
    return { text: target.content, messages: messages.filter((m) => m.id !== id) };
  }
  if (target.role === "assistant" && target.status === "interrupted" && target.replyTo) {
    const question = messages.find((m) => m.id === target.replyTo);
    if (!question) return null;
    return {
      text: question.content,
      messages: messages.filter((m) => m.id !== id && m.id !== question.id),
    };
  }
  return null;
}

/**
 * Enter sends, Shift+Enter is a newline, and nothing sends while an IME is
 * composing (Safari reports composition through keyCode 229 rather than
 * isComposing on the Enter that commits it).
 */
export function shouldSubmitOnKey(e: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode?: number;
}): boolean {
  return e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229;
}

/** Within `threshold` px of the bottom counts as "following the conversation". */
export function isNearBottom(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  threshold = 80,
): boolean {
  return scrollHeight - scrollTop - clientHeight <= threshold;
}

/**
 * Markdown flattened to something a screen reader can read aloud once, for the
 * reply-finished announcement. Not a full parser: it drops the markers the
 * coach actually uses (headings, list bullets, emphasis, code ticks, table
 * pipes and delimiter rows, link targets).
 */
export function plainText(md: string): string {
  return md
    .replace(/^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*\|?\s*$/gm, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/```[^\n]*\n?/g, "")
    .replace(/(\*\*|__|~~|\*|`)/g, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
