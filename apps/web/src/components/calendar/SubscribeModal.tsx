"use client";

import { useEffect, useState } from "react";

interface Props {
  onClose: () => void;
}

type State =
  | { phase: "loading" }
  | { phase: "ready"; url: string | null }
  | { phase: "error"; message: string };

async function call(method: "GET" | "POST" | "DELETE"): Promise<string | null> {
  const res = await fetch("/api/calendar/subscription", { method });
  if (!res.ok) throw new Error("Could not reach the calendar link. Try again.");
  const body = (await res.json()) as { url: string | null };
  return body.url;
}

/** `https://…` → `webcal://…`, which calendar apps open as a subscription. */
function webcal(url: string): string {
  return url.replace(/^https?:\/\//, "webcal://");
}

/**
 * "Subscribe in your calendar": turns the private .ics feed on, shows its
 * link, and lets the athlete reset or turn it off. State is local; the dialog
 * fetches the current link when it opens.
 */
export function SubscribeModal({ onClose }: Props) {
  const [state, setState] = useState<State>({ phase: "loading" });
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    call("GET")
      .then((url) => live && setState({ phase: "ready", url }))
      .catch((err: Error) => live && setState({ phase: "error", message: err.message }));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function run(method: "POST" | "DELETE") {
    setBusy(true);
    setCopied(false);
    try {
      setState({ phase: "ready", url: await call(method) });
    } catch (err) {
      setState({ phase: "error", message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const url = state.phase === "ready" ? state.url : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close dialog"
        onClick={onClose}
        className="absolute inset-0 bg-black/70 cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="subscribe-title"
        className="relative bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-md p-6"
      >
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-lg text-gray-500 hover:text-white hover:bg-gray-800 text-xl leading-none transition-colors cursor-pointer"
        >
          ×
        </button>
        <h3 id="subscribe-title" className="text-base text-white font-medium mb-1 pr-8">
          Subscribe in your calendar
        </h3>
        <p className="text-[13px] text-gray-400 leading-snug mb-4">
          Your planned sessions and workouts show up in Apple Calendar, Google Calendar
          or Outlook. Changes you make here reach them on their next refresh. Changes
          made in those apps don’t come back to TriLog.
        </p>

        {state.phase === "loading" && <p className="text-sm text-gray-500">Loading…</p>}

        {state.phase === "error" && <p className="text-red-400 text-[13px]">{state.message}</p>}

        {state.phase === "ready" && !url && (
          <button
            type="button"
            onClick={() => run("POST")}
            disabled={busy}
            className="btn btn-primary w-full"
          >
            {busy ? "Creating link…" : "Create my calendar link"}
          </button>
        )}

        {url && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <input
                readOnly
                value={url}
                aria-label="Calendar link"
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-[13px] text-gray-200 font-mono focus:outline-none focus:border-orange-500"
              />
              <button type="button" onClick={() => copy(url)} className="btn btn-secondary">
                {copied ? "Copied" : "Copy"}
              </button>
            </div>

            <a href={webcal(url)} className="btn btn-primary w-full">
              Open in Apple Calendar
            </a>

            <ul className="text-[13px] text-gray-400 leading-snug space-y-1.5 list-disc pl-4">
              <li>
                <span className="text-gray-300">Google Calendar:</span> Other calendars → + →
                From URL, then paste the link.
              </li>
              <li>
                <span className="text-gray-300">Outlook:</span> Add calendar → Subscribe from
                web, then paste the link.
              </li>
              <li>
                Keep the link private: anyone who has it can see your training calendar.
              </li>
            </ul>

            <div className="flex items-center justify-between border-t border-gray-800 pt-3">
              <button
                type="button"
                onClick={() => run("DELETE")}
                disabled={busy}
                className="btn btn-sm btn-quiet"
              >
                Turn off
              </button>
              <button
                type="button"
                onClick={() => run("POST")}
                disabled={busy}
                className="btn btn-sm btn-secondary"
                title="Makes a new link. The old one stops working."
              >
                Reset link
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
