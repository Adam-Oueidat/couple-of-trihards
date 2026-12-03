import Link from "next/link";
import { getSession } from "@/lib/session";
import { redirect } from "next/navigation";
import { devMockEnabled } from "@/lib/strava-mock";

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
    <main className="min-h-screen bg-gray-950 flex items-center justify-center">
      <div className="max-w-md w-full mx-4">
        <div className="text-center mb-10">
          <h1 className="font-display text-6xl font-bold text-white uppercase tracking-wide mb-2">
            Tri<span className="text-orange-500">Log</span>
          </h1>
          <p className="text-gray-400 text-lg">Triathlon training dashboard</p>
        </div>

        <div className="bg-gray-900 border border-gray-800 rounded-[14px] p-8 shadow-2xl">
          <div className="flex justify-center mb-6">
            <div className="grid grid-cols-3 gap-4 text-center w-full">
              {[
                { label: "Swim", color: "text-cyan-400" },
                { label: "Ride", color: "text-blue-400" },
                { label: "Run", color: "text-green-400" },
              ].map(({ label, color }) => (
                <div key={label} className="bg-gray-800 rounded-xl py-4">
                  <div className={`text-sm font-bold ${color}`}>{label}</div>
                </div>
              ))}
            </div>
          </div>

          <p className="text-gray-300 text-center mb-6 text-sm leading-relaxed">
            Connect your Strava account to see weekly volume,
            training load trends, and performance insights across
            all three disciplines.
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
