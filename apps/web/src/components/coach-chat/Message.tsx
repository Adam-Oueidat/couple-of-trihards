"use client";

import { memo, useEffect, useState } from "react";
import Link from "next/link";
import type { CoachAction } from "@/lib/chat-events";
import { Markdown } from "./Markdown";
import { type Activity, type ChatMessage, runningLabel } from "./thread";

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
  // A tool only counts as running while the reply is still streaming: once the
  // turn has settled (finished, stopped or failed) nothing is running any more.
  const working = streaming ? runningLabel(message.activities) : null;
  const settled = (message.activities ?? []).filter((a) => a.state !== "running");
  return (
    // While the reply streams its chunks are not announced (aria-live off
    // inside the log); the panel announces it once, whole, when it finishes.
    <div className="group flex flex-col items-start gap-1" aria-live={streaming ? "off" : undefined}>
      <div className="w-full max-w-full min-w-0 rounded-xl border border-gray-700 px-4 py-3 text-sm leading-6 text-gray-200">
        {waiting ? (
          <Working label={working ?? "Thinking"} />
        ) : (
          <>
            <Markdown source={message.content} />
            {working && (
              <p className="mt-2">
                <Working label={working} />
              </p>
            )}
          </>
        )}
      </div>
      {settled.length > 0 && (
        <ul className="flex w-full flex-col gap-1">
          {settled.map((a) => (
            <ActivityLine key={a.id} activity={a} />
          ))}
        </ul>
      )}
      {message.status === "interrupted" && (
        <FailureLine text="Reply cut off" onRetry={() => onRetry(message.id)} align="start" />
      )}
      {message.status === "done" && message.content && <CopyButton text={message.content} />}
    </div>
  );
}

function shortDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/** What the coach changed, as one line the athlete can check at a glance. */
export function actionText(action: CoachAction): string {
  if (action.kind === "workout_added") {
    return `Added to your calendar: ${action.name}, ${shortDate(action.date)}`;
  }
  return `Moved ${action.name} from ${shortDate(action.from)} to ${shortDate(action.to)}`;
}

/**
 * A finished tool call under the reply. One that changed the plan is a
 * confirmation with a way to go and look; one that failed says so, so the
 * athlete is not left trusting a change that did not happen. Finished
 * read-only work (comparing training blocks) leaves nothing behind.
 */
function ActivityLine({ activity }: { activity: Activity }) {
  if (activity.state === "failed") {
    return (
      <li className="flex items-center gap-2 px-1 text-xs leading-5 text-[var(--err)]">
        <StatusGlyph ok={false} />
        <span>Didn&apos;t go through: {activity.label.toLowerCase()}</span>
      </li>
    );
  }
  if (!activity.action) return null;
  return (
    <li className="flex items-start gap-2 px-1 text-xs leading-5 text-gray-400">
      <StatusGlyph ok />
      <span className="min-w-0 break-words">
        {actionText(activity.action)}
        {" · "}
        <Link
          href="/dashboard/calendar"
          className="text-gray-200 underline decoration-gray-600 underline-offset-2 hover:decoration-current"
        >
          View calendar
        </Link>
      </span>
    </li>
  );
}

function StatusGlyph({ ok }: { ok: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`mt-[3px] shrink-0 ${ok ? "text-[var(--ok)]" : ""}`}
    >
      {ok ? <path d="M3.5 8.5l3 3 6-7" /> : <path d="M4 4l8 8M12 4l-8 8" />}
    </svg>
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

/**
 * What the coach is doing right now ("Thinking", "Adding to your calendar"),
 * with three dots that fade; motion-reduce keeps just the words.
 */
function Working({ label }: { label: string }) {
  return (
    <span aria-hidden className="inline-flex items-center gap-2 text-gray-500">
      {label}…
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
