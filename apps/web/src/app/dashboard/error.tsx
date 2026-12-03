"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";

/**
 * What the athlete sees when the dashboard's server render throws.
 *
 * Before this existed there was no error boundary anywhere in the app, so any
 * throw inside the streamed <Suspense> subtree escaped to Next's built-in
 * handler — the unbranded "A server error occurred" screen, with no way back
 * other than the browser's reload button. Suspense catches pending promises,
 * not rejected ones; this file is what catches the rejection.
 *
 * It deliberately keeps the real header and the app's own palette, so a failed
 * data fetch reads as one broken panel inside TriLog rather than as the whole
 * site being down.
 */
export default function DashboardError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    // Server Component errors arrive here with their message stripped; the
    // digest is the only handle that ties this view to the CloudWatch line.
    console.error("dashboard render failed", error.digest ?? error.message);
  }, [error]);

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <header className="border-b border-gray-700 bg-gray-950">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <h1 className="font-display font-semibold text-xl text-white leading-none uppercase">
            Tri<span className="text-orange-500">Log</span>
          </h1>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-16">
        <div className="bg-gray-900 border border-gray-700 rounded-[14px] p-6 sm:p-8 max-w-xl">
          <p className="label">Couldn&apos;t load your training data</p>

          <h2 className="text-2xl font-medium text-white mt-2">Something went wrong</h2>

          <p className="text-gray-400 mt-3 leading-relaxed">
            This is usually Strava being briefly unavailable rather than a
            problem with your account or your data — nothing has been lost.
            Trying again in a moment normally works.
          </p>

          <div className="flex items-center gap-2 mt-6">
            <button type="button" onClick={() => unstable_retry()} className="btn btn-primary">
              Try again
            </button>
            <a
              href="https://status.strava.com"
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary"
            >
              Strava status
            </a>
          </div>

          {error.digest && (
            <p className="meta mt-6">
              Reference: {error.digest}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
