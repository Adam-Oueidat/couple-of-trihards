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
          <h1 className="font-display text-6xl font-semibold uppercase leading-none text-white">
            Tri<span className="text-orange-500">Log</span>
          </h1>
          <p className="mt-3 text-lg leading-snug text-gray-400">
            What to train next, drawn against your own threshold.
          </p>
        </div>

        <div className="rounded-2xl border border-gray-700 bg-gray-900 p-6 sm:p-8">
          <ThresholdMotif caption="A suggested run: 4 × 4 min just over threshold" />

          <p className="mt-6 mb-6 text-sm leading-relaxed text-gray-300">
            Connect Strava and TriLog reads your swims, rides and runs, suggests
            the session that fits your week, and tells you why.
          </p>

          {error && (
            <div className="mb-4 rounded-lg border border-red-500/40 px-4 py-3 text-sm text-red-400">
              {error === "access_denied"
                ? "Strava access was declined. Connect again to continue."
                : "Strava sign-in failed. Try connecting again."}
            </div>
          )}

          <a
            href={authUrl}
            className="btn btn-primary btn-lg w-full"
          >
            Connect with Strava
          </a>
          {devMockEnabled() && (
            // Dev server only: signs in a made-up athlete on generated data.
            <a
              href="/api/dev/login"
              className="btn btn-quiet mt-2 w-full"
            >
              Dev: sign in as a test athlete
            </a>
          )}

          <p className="mt-4 text-center text-xs text-gray-500">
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
