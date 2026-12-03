"use client";

import { memo, useEffect, useState } from "react";
import { Markdown } from "./Markdown";
import type { ChatMessage } from "./thread";

interface Props {
  message: ChatMessage;
  onRetry: (id: string) => void;
}

/**
 * One turn of the thread. Memoised: untouched messages keep their object
 * identity (see updateMessage), so a streaming reply re-renders only itself.
 * `onRetry` must be stable for that to hold.
 */
export const Message = memo(function Message({ message, onRetry }: Props) {
  if (message.role === "user") return <UserMessage message={message} onRetry={onRetry} />;
  return <CoachMessage message={message} onRetry={onRetry} />;
});

function UserMessage({ message, onRetry }: Props) {
  const failed = message.status === "failed";
  return (
    <div className="flex flex-col items-end gap-1">
      <div
        className={`max-w-[85%] rounded-xl bg-gray-800 px-4 py-2.5 text-sm leading-6 break-words whitespace-pre-wrap ${
          failed ? "text-gray-400" : "text-white"
        }`}
      >
        {message.content}
      </div>
      {failed && (
        <FailureLine text="Couldn't reach your coach" onRetry={() => onRetry(message.id)} align="end" />
      )}
    </div>
  );
}

function CoachMessage({ message, onRetry }: Props) {
  const streaming = message.status === "sending";
  const waiting = streaming && message.content === "";
  return (
    // While the reply streams its chunks are not announced (aria-live off
    // inside the log); the panel announces it once, whole, when it finishes.
    <div className="group flex flex-col items-start gap-1" aria-live={streaming ? "off" : undefined}>
      <div className="w-full max-w-full min-w-0 rounded-xl border border-gray-700 px-4 py-3 text-sm leading-6 text-gray-200">
        {waiting ? <Thinking /> : <Markdown source={message.content} />}
      </div>
      {message.status === "interrupted" && (
        <FailureLine text="Reply cut off" onRetry={() => onRetry(message.id)} align="start" />
      )}
      {message.status === "done" && message.content && <CopyButton text={message.content} />}
    </div>
  );
}

function FailureLine({
  text,
  onRetry,
  align,
}: {
  text: string;
  onRetry: () => void;
  align: "start" | "end";
}) {
  return (
    <div
      role="alert"
      className={`flex items-center gap-1 text-xs leading-4 text-[var(--err)] ${
        align === "end" ? "justify-end" : "justify-start"
      }`}
    >
      <span>{text}</span>
      <button type="button" onClick={onRetry} className="btn btn-quiet btn-sm">
        Retry
      </button>
    </div>
  );
}

/** "Thinking…" with three dots that fade; motion-reduce keeps just the word. */
function Thinking() {
  return (
    <span aria-hidden className="inline-flex items-center gap-2 text-gray-500">
      Thinking…
      <span className="inline-flex gap-1 motion-reduce:hidden">
        <span className="size-1 animate-pulse rounded-full bg-current" />
        <span className="size-1 animate-pulse rounded-full bg-current [animation-delay:200ms]" />
        <span className="size-1 animate-pulse rounded-full bg-current [animation-delay:400ms]" />
      </span>
    </span>
  );
}

/**
 * Copies the raw Markdown. Hidden until hover or focus where a fine pointer
 * can hover; always shown on touch, where there is no hover to reveal it.
 */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => {},
        );
      }}
      className="btn btn-quiet h-6 px-1.5 text-xs font-normal text-gray-500 opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:opacity-0"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
