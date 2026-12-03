import Link from "next/link";
import { getSession } from "@/lib/session";
import { redirect } from "next/navigation";
import { devMockEnabled } from "@/lib/strava-mock";
import { ThresholdMotif } from "@/components/ThresholdMotif";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await getSession();
  if (session.tokens) redirect("/dashboard");

  const { error } = await searchParams;
  // Route through the start handler so it can set the CSRF state cookie before
  // redirecting to Strava (a Server Component can't set cookies itself).
  const authUrl = "/api/auth/strava/start";

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-950 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8">
          <h1 className="font-display text-6xl font-bold uppercase leading-none tracking-wide text-white">
            Tri<span className="text-orange-500">Log</span>
          </h1>
          <p className="mt-3 text-lg leading-snug text-gray-400">
            What to train next, drawn against your own threshold.
          </p>
        </div>

        <div className="rounded-[14px] border border-gray-800 bg-gray-900 p-6 shadow-2xl sm:p-8">
          <ThresholdMotif caption="A suggested run: 4 × 4 min just over threshold" />

          <p className="mt-6 mb-6 text-sm leading-relaxed text-gray-300">
            Connect Strava and TriLog reads your swims, rides and runs, suggests
            the session that fits your week, and tells you why.
          </p>

          {error && (
            <div className="mb-4 px-4 py-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm text-center">
              {error === "access_denied"
                ? "Authorization was denied. Please try again."
                : "Authentication failed. Please try again."}
            </div>
          )}

          <a
            href={authUrl}
            className="block w-full py-3 px-6 bg-orange-500 hover:bg-orange-400 text-accent-fg font-bold text-center rounded-xl transition-colors duration-200 shadow-lg"
          >
            Connect with Strava
          </a>
          {devMockEnabled() && (
            // Dev server only: signs in a made-up athlete on generated data.
            <a
              href="/api/dev/login"
              className="mt-3 block w-full rounded-[10px] border border-dashed border-gray-700 px-6 py-2.5 text-center text-sm text-gray-400 transition-colors hover:border-gray-600 hover:text-white"
            >
              Dev: sign in as a test athlete
            </a>
          )}

          <p className="text-gray-600 text-xs text-center mt-4">
            Read-only Strava access · No tracking ·{" "}
            <Link href="/privacy" className="underline-offset-2 hover:text-gray-300 hover:underline">
              Privacy
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
