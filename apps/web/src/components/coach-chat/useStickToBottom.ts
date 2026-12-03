"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isNearBottom } from "./thread";

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Keeps a scrolling list pinned to its newest content while the reader is
 * already at (or within 80px of) the bottom, and lets go as soon as they
 * scroll up to read something earlier.
 *
 * Growth is watched with a ResizeObserver on the content rather than an effect
 * on every streamed chunk, and the follow is an instant jump: smooth-scrolling
 * on each chunk queues animations that lag behind the text and fight the
 * reader's own scrolling.
 */
export function useStickToBottom<S extends HTMLElement, C extends HTMLElement>() {
  const scrollRef = useRef<S>(null);
  const contentRef = useRef<C>(null);
  const pinnedRef = useRef(true);
  // True while our own smooth scroll is travelling: its intermediate scroll
  // events are not the reader scrolling away.
  const autoScrollingRef = useRef(false);
  const [showJump, setShowJump] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;

    const near = () => isNearBottom(el.scrollTop, el.scrollHeight, el.clientHeight);

    const onScroll = () => {
      if (autoScrollingRef.current) {
        if (near()) autoScrollingRef.current = false;
        return;
      }
      const atBottom = near();
      pinnedRef.current = atBottom;
      setShowJump(!atBottom);
    };
    // Any sign of the reader taking over cancels our smooth-scroll grace.
    const onIntent = () => {
      autoScrollingRef.current = false;
    };
    const onResize = () => {
      if (pinnedRef.current) el.scrollTop = el.scrollHeight;
      else setShowJump(!near());
    };

    const ro = new ResizeObserver(onResize);
    ro.observe(content);
    ro.observe(el); // the composer growing or the keyboard opening shrinks the view
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onIntent, { passive: true });
    el.addEventListener("touchstart", onIntent, { passive: true });
    el.addEventListener("keydown", onIntent);
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onIntent);
      el.removeEventListener("touchstart", onIntent);
      el.removeEventListener("keydown", onIntent);
    };
  }, []);

  /** Pin to the bottom now and keep following (the athlete just sent). */
  const pin = useCallback(() => {
    pinnedRef.current = true;
    autoScrollingRef.current = false;
    setShowJump(false);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  /** The "Jump to latest" button: smooth unless reduced motion is asked for. */
  const jumpToLatest = useCallback(() => {
    const el = scrollRef.current;
    pinnedRef.current = true;
    setShowJump(false);
    if (!el) return;
    if (prefersReducedMotion() || isNearBottom(el.scrollTop, el.scrollHeight, el.clientHeight, 1)) {
      el.scrollTop = el.scrollHeight;
    } else {
      autoScrollingRef.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      // A scrollbar drag sends no wheel or touch event; never hold the grace
      // longer than a smooth scroll takes.
      window.setTimeout(() => {
        autoScrollingRef.current = false;
      }, 1000);
    }
  }, []);

  return { scrollRef, contentRef, showJump, pin, jumpToLatest };
}
