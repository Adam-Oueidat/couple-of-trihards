"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { fetcher } from "@/lib/fetcher";
import { Composer } from "./coach-chat/Composer";
import { EmptyState } from "./coach-chat/EmptyState";
import { Message } from "./coach-chat/Message";
import {
  type ChatMessage,
  type Role,
  fromHistory,
  isSameLocalDay,
  nextId,
  plainText,
  prepareRetry,
  settleTurn,
  updateMessage,
} from "./coach-chat/thread";
import { useStickToBottom } from "./coach-chat/useStickToBottom";

interface ChatHistory {
  conversationId?: string | null;
  lastMessageAt?: number | null;
  messages?: { role: Role; content: string }[];
}

// The athlete's local calendar date (YYYY-MM-DD). Sent with each turn so the
// coach anchors on the user's real timezone instead of the server's UTC clock.
function localToday(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

// The IANA zone name, sent alongside the date because the coach's
// get_current_datetime tool reports a time as well: a real zone survives DST,
// where a fixed offset guessed from an old activity does not.
function localTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

interface Props {
  /**
   * A message typed into the dashboard's ask bar, to send as soon as the panel
   * is ready. `id` changes per submission so the same text can be asked twice.
   */
  queued?: { id: number; text: string } | null;
  onClose?: () => void;
  /** True while the panel is visible. The panel stays mounted when closed. */
  open?: boolean;
  /** Starter questions for the empty state. Falls back to built-in ones. */
  suggestions?: string[];
}

export function CoachChat({ queued = null, onClose, open = true, suggestions }: Props = {}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // The active conversation id is only sent with requests, never rendered — a
  // ref avoids re-rendering the whole chat each time it changes.
  const conversationIdRef = useRef<string | null>(null);
  // Set on the first send, before the response (and its conversation id)
  // arrives, so late history can never overwrite a turn already on screen.
  const startedRef = useRef(false);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  // Mirrors `streaming` for callbacks that must not be recreated per render.
  const streamingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // Text for the visually hidden status region: "thinking", then the finished
  // reply once, instead of the log reading out every streamed chunk.
  const [announcement, setAnnouncement] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { scrollRef, contentRef, showJump, pin, jumpToLatest } = useStickToBottom<
    HTMLDivElement,
    HTMLDivElement
  >();

  // History is read through SWR rather than an effect. The old effect awaited
  // twice and then called setMessages with no cancellation flag and no cleanup,
  // so a panel unmounted mid-flight still wrote to state.
  //
  // Resume the thread only if it is from today: a thread from a prior calendar
  // day is stale (its replayed turns carry old dates and confuse the coach), so
  // we leave the panel fresh and let the next message open a new one. The
  // browser clock is the athlete's real timezone, so it is the most accurate
  // day-boundary signal.
  const { isLoading: historyLoading } = useSWR<ChatHistory>("/api/chat/history", fetcher, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    // Seeded from onSuccess rather than an effect that mirrors `data` into
    // state: the panel owns `messages` (every turn appends to it), so this is a
    // one-time hydration, not derived state. Doing it in an effect would also
    // be a setState-in-effect cascade.
    onSuccess: (data) => {
      if (!isSameLocalDay(data.lastMessageAt, new Date()) || !data.conversationId) return;
      // Never clobber a thread the athlete has already started typing into.
      if (conversationIdRef.current !== null || startedRef.current) return;
      conversationIdRef.current = data.conversationId;
      if (Array.isArray(data.messages)) setMessages(fromHistory(data.messages));
    },
    // Best-effort: the athlete can still chat without history.
    onError: () => {},
  });

  // Begin a fresh thread. Non-destructive: the old conversation stays in the DB
  // and gets summarized server-side when the next message opens a new thread.
  // A draft in the composer is kept: it is likely the new thread's question.
  function clearChat() {
    if (streaming) return;
    conversationIdRef.current = null;
    setMessages([]);
    setAnnouncement("");
  }

  // `send` reads only refs and stable setters, so it is stable itself: the
  // memoised messages get a stable onRetry, and the queued effect below can
  // list it as a dependency.
  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!content || streamingRef.current) return;

      startedRef.current = true;
      streamingRef.current = true;
      setStreaming(true);
      const userId = nextId();
      const replyId = nextId();
      // Sending always brings the newest turn into view, even if the athlete
      // had scrolled up to read.
      pin();
      setMessages((prev) => [
        ...prev,
        { id: userId, role: "user", content, status: "sending" },
        { id: replyId, role: "assistant", content: "", status: "sending", replyTo: userId },
      ]);
      setAnnouncement("Your coach is thinking");

      const controller = new AbortController();
      abortRef.current = controller;
      let assistantText = "";

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: [{ role: "user", content }],
            conversationId: conversationIdRef.current,
            today: localToday(),
            timezone: localTimeZone(),
          }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          throw new Error(`Request failed (${res.status})`);
        }

        const newConvId = res.headers.get("X-Conversation-Id");
        if (newConvId && newConvId !== conversationIdRef.current) {
          conversationIdRef.current = newConvId;
        }
        setMessages((prev) => updateMessage(prev, userId, { status: "done" }));

        const reader = res.body.getReader();
        const decoder = new TextDecoder();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          assistantText += decoder.decode(value, { stream: true });
          const snapshot = assistantText;
          setMessages((prev) => updateMessage(prev, replyId, { content: snapshot }));
        }
        assistantText += decoder.decode();

        if (assistantText) {
          const finalText = assistantText;
          setMessages((prev) =>
            updateMessage(prev, replyId, { content: finalText, status: "done" }),
          );
          setAnnouncement(`Coach replied: ${plainText(finalText)}`);
        } else {
          // An empty body is a reply that never came.
          setMessages((prev) => settleTurn(prev, userId, replyId, "", "failed"));
          setAnnouncement("");
        }
      } catch (err) {
        // Stop is not a failure: keep what streamed and say nothing alarming.
        const stopped = controller.signal.aborted;
        if (!stopped) console.error(err);
        const partial = assistantText;
        setMessages((prev) =>
          settleTurn(prev, userId, replyId, partial, stopped ? "stopped" : "failed"),
        );
        setAnnouncement(stopped ? "Stopped" : "");
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        streamingRef.current = false;
        setStreaming(false);
      }
    },
    [pin],
  );

  function stop() {
    abortRef.current?.abort();
  }

  // Never leave a request streaming into an unmounted panel.
  useEffect(() => () => abortRef.current?.abort(), []);

  // The latest thread for `retry`, which must stay stable for the memoised
  // rows and so cannot close over `messages`.
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const retry = useCallback(
    (id: string) => {
      if (streamingRef.current) return;
      const plan = prepareRetry(messagesRef.current, id);
      if (!plan) return;
      // Drop the failed turn, then resend: `send` appends it again at the end,
      // which is where the failed one already was. Both updates batch in order.
      setMessages(plan.messages);
      void send(plan.text);
    },
    [send],
  );

  // Waits for today's history first: sending before it lands would start a
  // second conversation and then have the history overwrite the reply. Also
  // waits out a reply already streaming, rather than dropping the question.
  const sentQueuedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!queued || historyLoading || streaming || sentQueuedRef.current === queued.id) return;
    sentQueuedRef.current = queued.id;
    void send(queued.text);
  }, [queued, historyLoading, streaming, send]);

  // Focus the composer each time the panel opens, but only with a mouse or
  // trackpad: on a touch screen focusing pops the keyboard over the thread
  // before the athlete has asked for it.
  useEffect(() => {
    if (!open) return;
    if (!window.matchMedia("(pointer: fine)").matches) return;
    textareaRef.current?.focus({ preventScroll: true });
  }, [open]);

  const showEmpty = messages.length === 0 && !historyLoading;

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-gray-700 bg-gray-900">
      <div className="flex items-center justify-between gap-3 border-b border-gray-700 py-3 pr-3 pl-5">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-white">Coach</h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Grounded in your last 12 months of Strava data
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={clearChat}
              disabled={streaming}
              className="btn btn-secondary btn-sm"
            >
              New chat
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close coach"
              className="btn btn-quiet btn-sm w-8 p-0"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden
              >
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          )}
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label="Conversation with your coach"
          className="h-full overflow-y-auto overscroll-contain"
        >
          {/* min-h-full + justify-end keeps a short thread (and the empty
              state) resting just above the composer. */}
          <div ref={contentRef} className="flex min-h-full flex-col justify-end gap-4 p-5">
            {showEmpty && <EmptyState suggestions={suggestions} onPick={send} />}
            {messages.map((m) => (
              <Message key={m.id} message={m} onRetry={retry} />
            ))}
          </div>
        </div>

        {showJump && (
          <button
            type="button"
            onClick={jumpToLatest}
            className="btn btn-secondary btn-sm absolute bottom-3 left-1/2 -translate-x-1/2 shadow-sm shadow-black/10"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M8 3v10M4 9l4 4 4-4" />
            </svg>
            Jump to latest
          </button>
        )}
      </div>

      <p role="status" className="sr-only">
        {announcement}
      </p>

      <Composer
        value={input}
        onChange={setInput}
        onSubmit={() => {
          const text = input;
          setInput("");
          void send(text);
        }}
        onStop={stop}
        streaming={streaming}
        textareaRef={textareaRef}
      />
    </div>
  );
}
