"use client";

import useSWR from "swr";
import { fetcher } from "@/lib/fetcher";

export interface ConversationSummary {
  id: string;
  startedAt: number;
  lastMessageAt: number;
  title: string | null;
}

interface Props {
  /** The conversation on screen in the thread view, marked in the list. */
  activeId: string | null;
  /** The id of a conversation being opened, to show it as busy. */
  openingId: string | null;
  /** Set when the last attempt to open a conversation failed. */
  openError: boolean;
  onOpen: (conversation: ConversationSummary) => void;
}

/** "Today", "Yesterday", or the date; the year only when it is not this one. */
export function conversationDay(ts: number, now: Date): string {
  const d = new Date(ts * 1000);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Past conversations, newest first. Fetched only while this view is open. */
export function HistoryList({ activeId, openingId, openError, onOpen }: Props) {
  const { data, error, isLoading, mutate } = useSWR<{ conversations: ConversationSummary[] }>(
    "/api/chat/conversations",
    fetcher,
    { revalidateOnFocus: false },
  );
  const now = new Date();

  if (isLoading) {
    return <p className="p-5 text-sm text-gray-500">Loading your conversations…</p>;
  }
  if (error || !data) {
    return (
      <div role="alert" className="flex items-center gap-1 p-5 text-sm text-[var(--err)]">
        <span>Couldn&apos;t load your conversations</span>
        <button type="button" onClick={() => void mutate()} className="btn btn-quiet btn-sm">
          Retry
        </button>
      </div>
    );
  }
  if (data.conversations.length === 0) {
    return (
      <p className="p-5 text-sm leading-6 text-gray-500">
        No conversations yet. Everything you ask your coach is kept here.
      </p>
    );
  }

  return (
    <div className="p-2">
      {openError && (
        <p role="alert" className="px-3 py-2 text-xs text-[var(--err)]">
          Couldn&apos;t open that conversation. Try again.
        </p>
      )}
      <ul>
        {data.conversations.map((c) => {
          const active = c.id === activeId;
          return (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onOpen(c)}
                disabled={openingId !== null}
                aria-current={active ? "true" : undefined}
                className={`flex w-full cursor-pointer flex-col gap-0.5 rounded-lg px-3 py-2 text-left transition-colors hover:bg-gray-800 disabled:cursor-default ${
                  active ? "bg-gray-800" : ""
                } ${openingId !== null && openingId !== c.id ? "opacity-60" : ""}`}
              >
                <span className="meta">
                  {conversationDay(c.lastMessageAt, now)}
                  {openingId === c.id ? " · Opening…" : ""}
                </span>
                <span className="truncate text-sm leading-5 text-gray-200">
                  {c.title ?? "Untitled conversation"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
