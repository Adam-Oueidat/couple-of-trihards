"use client";

import { useEffect, useRef, useState } from "react";

interface Props {
  onClose: () => void;
}

interface Feed {
  /** Whether a link exists and is serving. */
  active: boolean;
  /** The link, when it can be shown; null for an active link that cannot. */
  url: string | null;
}

type Confirm = "reset" | "off" | null;

async function call(method: "GET" | "POST" | "DELETE"): Promise<Feed> {
  const res = await fetch("/api/calendar/subscription", { method });
  if (!res.ok) throw new Error("Could not reach the calendar link. Try again.");
  return (await res.json()) as Feed;
}

/** `https://…` → `webcal://…`, which calendar apps open as a subscription. */
function webcal(url: string): string {
  return url.replace(/^https?:\/\//, "webcal://");
}

const CONFIRM_COPY: Record<Exclude<Confirm, null>, { text: string; action: string }> = {
  reset: {
    text: "A new link replaces this one. Calendars using the old link stop updating until you add the new one.",
    action: "Reset link",
  },
  off: {
    text: "The link stops working in every calendar you added it to.",
    action: "Turn off",
  },
};

/**
 * "Subscribe in your calendar": turns the private .ics feed on, shows its
 * link, and lets the athlete reset or turn it off. A native modal <dialog>,
 * so focus moves in, stays in, and Escape closes it.
 */
export function SubscribeModal({ onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);

  // Whatever had focus when the dialog first rendered (the Subscribe button).
  // Read during the first render, not in the effect: by the time an effect
  // re-runs (Strict Mode), focus is already inside the dialog.
  const [opener] = useState(() =>
    typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null),
  );

  // Open as a modal on mount; on unmount hand focus back to the opener.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => opener?.focus();
  }, [opener]);

  useEffect(() => {
    let live = true;
    call("GET")
      .then((f) => live && setFeed(f))
      .catch((err: Error) => live && setError(err.message));
    return () => {
      live = false;
    };
  }, []);

  async function run(method: "POST" | "DELETE") {
    setBusy(true);
    setError(null);
    setCopied(null);
    try {
      setFeed(await call(method));
      setConfirm(null);
    } catch (err) {
      // Keep the link on screen: a failed reset or turn-off changed nothing.
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  }

  const url = feed?.url ?? null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="subscribe-title"
      // Escape fires `cancel`; let the parent unmount us instead of the
      // browser closing a dialog React still renders.
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // A click whose target is the <dialog> itself landed on the backdrop.
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="m-auto bg-gray-900 border border-gray-700 rounded-2xl w-[calc(100%-2rem)] max-w-md p-0 text-left backdrop:bg-black/70"
    >
      <div className="relative p-6">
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

        {!feed && !error && <p className="text-sm text-gray-500">Loading…</p>}

        {feed && !feed.active && (
          <button
            type="button"
            onClick={() => run("POST")}
            disabled={busy}
            className="btn btn-primary w-full"
          >
            {busy ? "Creating link…" : "Create my calendar link"}
          </button>
        )}

        {feed?.active && (
          <div className="space-y-4">
            {url ? (
              <>
                <div className="flex gap-2">
                  <input
                    readOnly
                    value={url}
                    aria-label="Calendar link"
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-w-0 flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-[13px] text-gray-200 font-mono focus:outline-none focus:border-orange-500"
                  />
                  <button type="button" onClick={() => copy(url)} className="btn btn-secondary">
                    {copied === "yes" ? "Copied" : "Copy"}
                  </button>
                </div>
                {copied === "failed" && (
                  <p className="text-[13px] text-gray-400">
                    Couldn’t copy. Select the link and copy it yourself.
                  </p>
                )}

                <a href={webcal(url)} className="btn btn-primary w-full">
                  Open in Apple Calendar
                </a>

                <ul className="text-[13px] text-gray-400 leading-snug space-y-1.5 list-disc pl-4">
                  <li>
                    <span className="text-gray-300">Google Calendar:</span> Other calendars → +
                    → From URL, then paste the link.
                  </li>
                  <li>
                    <span className="text-gray-300">Outlook:</span> Add calendar → Subscribe
                    from web, then paste the link.
                  </li>
                  <li>
                    Keep the link private: anyone who has it can see your training calendar.
                  </li>
                </ul>
              </>
            ) : (
              <p className="rounded-lg border border-gray-700 bg-gray-800 px-3 py-3 text-[13px] text-gray-300 leading-snug">
                Your calendar link is on, but it can’t be shown again. Reset it to get a new
                link, or turn it off.
              </p>
            )}

            {confirm ? (
              <div className="rounded-lg border border-gray-700 px-3 py-3 space-y-3">
                <p className="text-[13px] text-gray-300 leading-snug">{CONFIRM_COPY[confirm].text}</p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirm(null)}
                    disabled={busy}
                    className="btn btn-sm btn-quiet"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => run(confirm === "reset" ? "POST" : "DELETE")}
                    disabled={busy}
                    className={`btn btn-sm ${confirm === "off" ? "btn-danger" : "btn-primary"}`}
                  >
                    {busy ? "Working…" : CONFIRM_COPY[confirm].action}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between border-t border-gray-800 pt-3">
                <button
                  type="button"
                  onClick={() => setConfirm("off")}
                  className="btn btn-sm btn-quiet"
                >
                  Turn off
                </button>
                <button
                  type="button"
                  onClick={() => setConfirm("reset")}
                  className="btn btn-sm btn-secondary"
                >
                  Reset link
                </button>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-red-400 text-[13px]">{error}</p>
            {!feed && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  call("GET").then(setFeed, (err: Error) => setError(err.message));
                }}
                className="btn btn-sm btn-secondary"
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
