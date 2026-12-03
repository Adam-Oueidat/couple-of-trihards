"use client";

import { useEffect, useSyncExternalStore } from "react";

// The `dark` class on <html> is the single source of truth (a pre-hydration
// FOUC script sets it before React mounts). Derive the toggle's state from it
// via useSyncExternalStore instead of mirroring it into React state in an
// effect — that avoids a setState-in-effect, and the server snapshot is a
// stable `false` so there's no hydration mismatch.
function subscribe(callback: () => void): () => void {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}

const getSnapshot = () => document.documentElement.classList.contains("dark");

function SunGlyph() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="2.5" />
      <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.3 3.3l1.1 1.1M11.6 11.6l1.1 1.1M11.6 4.4l1.1-1.1M4.4 11.6l-1.1 1.1" />
    </svg>
  );
}

function MoonGlyph() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M13 9.5A6 6 0 1 1 6.5 3a4.5 4.5 0 0 0 6.5 6.5z" />
    </svg>
  );
}

/**
 * Light | dark as a two-cell segmented control: the sun always sits on the
 * left, the moon on the right, and the active one gets the raised surface.
 * (The old sliding thumb carried a copy of the active glyph over the track's
 * own, so dark mode read as a moon on both sides.)
 */
export function ThemeToggle() {
  const isDark = useSyncExternalStore(subscribe, getSnapshot, () => false);

  // Live-follow OS preference if the user hasn't made an explicit choice. This
  // only toggles the <html> class; the store subscription above re-renders us.
  useEffect(() => {
    const stored = localStorage.getItem("theme");
    if (stored === "light" || stored === "dark") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () =>
      document.documentElement.classList.toggle("dark", media.matches);
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, []);

  function choose(dark: boolean) {
    if (dark === isDark) return;
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("theme", dark ? "dark" : "light");
  }

  const cell = (active: boolean) =>
    `flex h-7 w-8 cursor-pointer items-center justify-center rounded-md transition-colors ${
      active ? "bg-gray-800 text-white" : "text-gray-500 hover:text-white"
    }`;

  return (
    <div
      role="group"
      aria-label="Theme"
      className="inline-flex shrink-0 items-center rounded-lg border border-gray-700 bg-gray-950 p-0.5"
    >
      <button
        type="button"
        onClick={() => choose(false)}
        aria-pressed={!isDark}
        aria-label="Light theme"
        title="Light theme"
        className={cell(!isDark)}
      >
        <SunGlyph />
      </button>
      <button
        type="button"
        onClick={() => choose(true)}
        aria-pressed={isDark}
        aria-label="Dark theme"
        title="Dark theme"
        className={cell(isDark)}
      >
        <MoonGlyph />
      </button>
    </div>
  );
}
