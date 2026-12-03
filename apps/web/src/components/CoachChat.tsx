"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR, { mutate as mutateCache } from "swr";
import { EVENT_STREAM_CONTENT_TYPE, EventDecoder } from "@/lib/chat-events";
import { fetcher } from "@/lib/fetcher";
import { Composer } from "./coach-chat/Composer";
import { EmptyState } from "./coach-chat/EmptyState";
import { type ConversationSummary, HistoryList, conversationDay } from "./coach-chat/HistoryList";
import { Message, actionText } from "./coach-chat/Message";
import {
  type Activity,
  type ChatMessage,
  type HistoryRow,
  applyActivity,
  fromHistory,
  isSameLocalDay,
  nextId,
  plainText,
  prepareRetry,
  settleTurn,
  updateMessage,
} from "./coach-chat/thread";
import { useStickToBottom } from "./coach-chat/useStickToBottom";
import { OVERRIDES_KEY, WORKOUTS_KEY } from "./usePlanEdits";

interface ChatHistory {
  conversationId?: string | null;
  lastMessageAt?: number | null;
  messages?: HistoryRow[];
}

// The coach added or moved something from chat: the calendar and plan read
// those through SWR (see usePlanEdits), so re-read them rather than leave the
// athlete looking at a calendar that does not show what the reply just said.
function refreshPlanEdits() {
  void mutateCache(
    (key) => Array.isArray(key) && (key[0] === WORKOUTS_KEY || key[0] === OVERRIDES_KEY),
  );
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
  // "history" swaps the thread for the list of past conversations.
  const [view, setView] = useState<"thread" | "history">("thread");
  // Set while a conversation from an earlier day is on screen. Those are
  // read-only: replaying old dated turns confuses the coach, so the next
  // message always opens a new thread instead.
  const [pastDay, setPastDay] = useState<number | null>(null);
  const pastRef = useRef(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openError, setOpenError] = useState(false);
  // The live thread's id as of opening the list, to mark it there.
  const [listActiveId, setListActiveId] = useState<string | null>(null);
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
    pastRef.current = false;
    setPastDay(null);
    setView("thread");
    setMessages([]);
    setAnnouncement("");
  }

  // Open a conversation from the history list. Today's is resumed (the next
  // message continues it); an earlier day's is shown read-only.
  async function openConversation(c: ConversationSummary) {
    if (streamingRef.current || openingId) return;
    if (c.id === conversationIdRef.current && !pastRef.current) {
      setView("thread");
      return;
    }
    setOpeningId(c.id);
    setOpenError(false);
    try {
      const data = await fetcher<ChatHistory>(
        `/api/chat/history?conversation_id=${encodeURIComponent(c.id)}`,
      );
      if (!data.conversationId) throw new Error("Conversation not found");
      // From here the panel shows what the athlete picked: late default
      // history must not replace it.
      startedRef.current = true;
      const today = isSameLocalDay(data.lastMessageAt, new Date());
      conversationIdRef.current = today ? data.conversationId : null;
      pastRef.current = !today;
      setPastDay(today ? null : (data.lastMessageAt ?? c.lastMessageAt));
      setMessages(fromHistory(data.messages ?? []));
      setAnnouncement("");
      pin();
      setView("thread");
    } catch (err) {
      console.error(err);
      setOpenError(true);
    } finally {
      setOpeningId(null);
    }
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
      // A question asked while an earlier day's conversation is on screen (the
      // dashboard's ask bar can do that) starts a new thread, not a mixed one.
      if (pastRef.current) {
        pastRef.current = false;
        conversationIdRef.current = null;
        setPastDay(null);
        setMessages([]);
      }
      setView("thread");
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
      let activities: Activity[] | undefined;

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: [{ role: "user", content }],
            conversationId: conversationIdRef.current,
            today: localToday(),
            timezone: localTimeZone(),
            // Ask for the event stream: text plus what the coach is doing.
            events: true,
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

        // An older server (or a proxy that rewrote the reply) answers in plain
        // text: the content type says which one this is.
        const asEvents = (res.headers.get("Content-Type") ?? "").startsWith(
          EVENT_STREAM_CONTENT_TYPE.split(";")[0],
        );
        const eventDecoder = new EventDecoder();
        const take = (chunk: string) => {
          if (!chunk) return;
          if (!asEvents) {
            assistantText += chunk;
          } else {
            for (const event of eventDecoder.push(chunk)) {
              if (event.t === "text") {
                assistantText += event.v;
              } else {
                activities = applyActivity(activities, event);
                if (event.state === "done" && event.action) refreshPlanEdits();
              }
            }
          }
          const snapshot = assistantText;
          const acts = activities;
          setMessages((prev) =>
            updateMessage(prev, replyId, acts ? { content: snapshot, activities: acts } : { content: snapshot }),
          );
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          take(decoder.decode(value, { stream: true }));
        }
        take(decoder.decode());

        if (assistantText) {
          const finalText = assistantText;
          setMessages((prev) =>
            updateMessage(prev, replyId, { content: finalText, status: "done" }),
          );
          const changes = (activities ?? [])
            .filter((a) => a.state === "done" && a.action)
            .map((a) => actionText(a.action!));
          setAnnouncement(
            [`Coach replied: ${plainText(finalText)}`, ...changes].join(". "),
          );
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

  const showEmpty = messages.length === 0 && !historyLoading && pastDay === null;

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-gray-700 bg-gray-900">
      <div className="flex items-center justify-between gap-3 border-b border-gray-700 py-3 pr-3 pl-5">
        <div className="min-w-0">
          <h2 className="text-base font-medium text-white">
            {view === "history" ? "Conversations" : "Coach"}
          </h2>
          <p className="mt-0.5 truncate text-xs text-gray-500">
            {view === "history"
              ? "Everything you have asked your coach"
              : pastDay !== null
                ? `From ${conversationDay(pastDay, new Date()).replace("Yesterday", "yesterday")}`
                : "Grounded in your last 12 months of Strava data"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {view === "history" ? (
            <button type="button" onClick={() => setView("thread")} className="btn btn-secondary btn-sm">
              Back
            </button>
          ) : (
            <>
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
              <button
                type="button"
                onClick={() => {
                  setOpenError(false);
                  // Read here, in the handler: the id lives in a ref.
                  setListActiveId(pastRef.current ? null : conversationIdRef.current);
                  setView("history");
                }}
                disabled={streaming}
                aria-label="Past conversations"
                title="Past conversations"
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
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <circle cx="8" cy="8" r="5.5" />
                  <path d="M8 5v3l2 1.5" />
                </svg>
              </button>
            </>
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

      {view === "history" && (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <HistoryList
            activeId={listActiveId}
            openingId={openingId}
            openError={openError}
            onOpen={(c) => void openConversation(c)}
          />
        </div>
      )}

      <div className={`relative min-h-0 flex-1 ${view === "history" ? "hidden" : ""}`}>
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

      {view === "thread" && pastDay !== null && (
        <div className="flex items-center justify-between gap-3 border-t border-gray-700 px-5 py-3">
          <p className="text-xs leading-4 text-gray-500">
            This conversation is closed. Your coach still remembers it.
          </p>
          <button type="button" onClick={clearChat} className="btn btn-primary btn-sm shrink-0">
            New chat
          </button>
        </div>
      )}

      <div className={view === "history" || pastDay !== null ? "hidden" : ""}>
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
    </div>
  );
}
