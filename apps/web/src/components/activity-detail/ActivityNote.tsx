"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import useSWR from "swr";
import { fetcher } from "@/lib/fetcher";

// Mirrors MAX_ACTIVITY_NOTE_CHARS in lib/activity-notes.ts, which is server
// code and cannot be imported here. The route enforces the real limit.
const MAX_CHARS = 2000;
const SHOW_COUNT_WITHIN = 200;

export interface ActivityNoteData {
  text: string;
  /** Unix seconds. */
  updatedAt: number;
}

export interface ActivityNoteResponse {
  note: ActivityNoteData | null;
  /** Unix seconds the saved analysis was written, or null if there is none. */
  analysisAt: number | null;
}

/** The SWR key for an activity's note. The modal reads the same key. */
export function activityNoteKey(activityId: number | string): string {
  return `/api/activities/${activityId}/note`;
}

/** True when the note was written or changed after the saved analysis. */
export function noteChangedSinceAnalysis(data: ActivityNoteResponse | undefined): boolean {
  if (!data?.note || data.analysisAt == null) return false;
  return data.note.updatedAt > data.analysisAt;
}

interface Props {
  activityId: number;
}

/**
 * The athlete's private note on one activity: why the day went the way it did.
 * The coach analysis reads it. Render it keyed by activity id so a draft never
 * carries over to another activity.
 */
export function ActivityNote({ activityId }: Props) {
  const key = activityNoteKey(activityId);
  const { data, error: loadError, mutate } = useSWR<ActivityNoteResponse>(key, fetcher, {
    revalidateOnFocus: false,
  });
  const note = data?.note ?? null;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  // The failed action, so Retry runs it again with whatever the draft is now.
  const [error, setError] = useState<{ message: string; action: "save" | "remove" } | null>(null);
  const [saved, setSaved] = useState(false);

  const fieldId = useId();
  const helpId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const focusOnEdit = useRef(false);

  // With no saved note the field is always open; with one, only after Edit.
  const showField = data !== undefined && (note === null || editing);

  // Grow to fit before paint; rows={3} is the floor, the max-height the cap.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || el.getClientRects().length === 0) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [draft, showField]);

  useEffect(() => {
    if (showField && focusOnEdit.current) {
      focusOnEdit.current = false;
      const el = textareaRef.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }
  }, [showField]);

  function applyNote(next: ActivityNoteData | null) {
    // The response is the truth: write it into the cache, keep analysisAt.
    void mutate(
      (cur) => ({ note: next, analysisAt: cur?.analysisAt ?? null }),
      { revalidate: false },
    );
  }

  async function save() {
    if (busy) return;
    const text = draft;
    if (text.length > MAX_CHARS) return;
    // Nothing to do: a blank new note, or an edit that changed nothing.
    if (note === null ? text.trim() === "" : text.trim() === note.text) {
      if (note) setEditing(false);
      return;
    }
    setBusy("save");
    setError(null);
    setSaved(false);
    let message = "Could not save your note.";
    try {
      const res = await fetch(key, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        if (res.status === 400) message = "Could not save: keep the note under 2,000 characters.";
        throw new Error(`Failed (${res.status})`);
      }
      const body = (await res.json()) as { note: ActivityNoteData | null };
      applyNote(body.note);
      setEditing(false);
      setDraft("");
      setSaved(body.note !== null);
    } catch {
      // The draft stays in the field; only the error line is new.
      setError({ message, action: "save" });
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (busy) return;
    setBusy("remove");
    setError(null);
    setSaved(false);
    try {
      const res = await fetch(key, { method: "DELETE" });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      applyNote(null);
      setEditing(false);
      setDraft("");
    } catch {
      setError({ message: "Could not remove your note.", action: "remove" });
    } finally {
      setBusy(null);
    }
  }

  function startEditing() {
    if (!note) return;
    setDraft(note.text);
    setError(null);
    setSaved(false);
    focusOnEdit.current = true;
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setDraft("");
    setError(null);
  }

  const remaining = MAX_CHARS - draft.length;
  const showCount = remaining <= SHOW_COUNT_WITHIN;
  const unchanged = note === null ? draft.trim() === "" : draft.trim() === note.text;

  const fieldClass =
    "block w-full max-h-[268px] resize-none overflow-y-auto rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-base leading-6 text-white placeholder:text-gray-500 transition-colors duration-150 ease-[var(--ease-out)] focus:border-orange-500 focus:outline-none read-only:text-gray-400 md:max-h-[220px] md:text-sm md:leading-5";

  const errorLine = error && (
    <div role="alert" className="flex flex-wrap items-center gap-x-2 text-[13px] text-[var(--err)]">
      <span>{error.message}</span>
      <button
        type="button"
        onClick={() => void (error.action === "save" ? save() : remove())}
        disabled={busy !== null}
        className="btn btn-quiet btn-sm"
      >
        Retry
      </button>
    </div>
  );

  return (
    <div className="space-y-2">
      <div>
        {showField ? (
          <label htmlFor={fieldId} className="label block">
            Your note
          </label>
        ) : (
          <h3 className="label">Your note</h3>
        )}
        <p id={helpId} className="text-[13px] leading-5 text-gray-500">
          Private to you. Your coach reads it when analysing this session
        </p>
      </div>

      {data === undefined && !loadError && (
        // Reserves the field's height so the panel does not jump on load. Not a
        // control the athlete can use yet, so it is hidden from assistive tech.
        <div
          aria-hidden
          className="h-[90px] rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-base leading-6 text-gray-600 md:h-[78px] md:text-sm md:leading-5"
        >
          …
        </div>
      )}

      {data === undefined && loadError && (
        <div role="alert" className="flex flex-wrap items-center gap-x-2 text-[13px] text-[var(--err)]">
          <span>Could not load your note.</span>
          <button type="button" onClick={() => void mutate()} className="btn btn-quiet btn-sm">
            Retry
          </button>
        </div>
      )}

      {showField && (
        <>
          <textarea
            ref={textareaRef}
            id={fieldId}
            aria-describedby={helpId}
            rows={3}
            maxLength={MAX_CHARS}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setSaved(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void save();
              }
            }}
            readOnly={busy !== null}
            aria-busy={busy === "save"}
            placeholder="Why you did it this way, how it felt, what changed"
            className={fieldClass}
          />
          {errorLine}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy !== null || unchanged || remaining < 0}
              className="btn btn-secondary btn-sm"
            >
              {busy === "save" ? "Saving…" : "Save"}
            </button>
            {note && (
              <button
                type="button"
                onClick={cancelEditing}
                disabled={busy !== null}
                className="btn btn-quiet btn-sm"
              >
                Cancel
              </button>
            )}
            {showCount && (
              <span className={`meta ml-auto ${remaining <= 0 ? "text-[var(--err)]" : ""}`}>
                {draft.length} / {MAX_CHARS}
              </span>
            )}
          </div>
        </>
      )}

      {!showField && note && (
        <>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-200">
            {note.text}
          </p>
          {errorLine}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={startEditing}
              disabled={busy !== null}
              className="btn btn-secondary btn-sm"
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => void remove()}
              disabled={busy !== null}
              className="btn btn-quiet btn-sm"
            >
              {busy === "remove" ? "Removing…" : "Remove"}
            </button>
            <span role="status" className="meta ml-auto">
              {saved ? "Saved" : ""}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
