"use client";

import { type RefObject, useLayoutEffect } from "react";
import { shouldSubmitOnKey } from "./thread";

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  /** A reply is streaming: Send becomes Stop, but typing a draft stays open. */
  streaming: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

/**
 * One row that grows to about six, then scrolls. 16px text below `md` so iOS
 * does not zoom into the field on focus, 14px from `md` up.
 *
 * Heights: mobile 24px line + 18px padding + 2px border = 44px (one touch
 * target, matching the button); `md` 20 + 14 + 2 = 36px, the default control.
 * The max-heights are those plus five more lines.
 */
export function Composer({ value, onChange, onSubmit, onStop, streaming, textareaRef }: Props) {
  // Grow to fit before paint. The max-height class caps it; past that it scrolls.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    // Hidden panel (display: none) measures 0: leave the last good height.
    if (!el || el.getClientRects().length === 0) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [value, textareaRef]);

  const canSend = !streaming && value.trim().length > 0;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSubmit();
      }}
      className="flex items-end gap-2 border-t border-gray-700 p-4"
    >
      <textarea
        ref={textareaRef}
        rows={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (
            shouldSubmitOnKey({
              key: e.key,
              shiftKey: e.shiftKey,
              isComposing: e.nativeEvent.isComposing,
              keyCode: e.keyCode,
            })
          ) {
            e.preventDefault();
            if (canSend) onSubmit();
          }
        }}
        aria-label="Message to your coach"
        placeholder="Ask your coach"
        enterKeyHint="send"
        className="max-h-[164px] min-w-0 flex-1 resize-none overflow-y-auto rounded-lg border border-gray-700 bg-gray-800 px-3 py-[9px] text-base leading-6 text-white placeholder-gray-500 transition-colors duration-150 ease-[var(--ease-out)] focus:border-orange-500 focus:outline-none md:max-h-[136px] md:py-[7px] md:text-sm md:leading-5"
      />
      {streaming ? (
        <button type="button" onClick={onStop} className="btn btn-secondary h-11 md:h-9">
          Stop
        </button>
      ) : (
        <button type="submit" disabled={!canSend} className="btn btn-primary h-11 md:h-9">
          Send
        </button>
      )}
    </form>
  );
}
