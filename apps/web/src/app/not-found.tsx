import Link from "next/link";

/**
 * The 404 for any unmatched URL (and any `notFound()` call without a nearer
 * not-found file). It renders inside the root layout, so the fonts, theme
 * script and tokens are all here. "/" sends a signed-in athlete straight on to
 * the dashboard and everyone else to the sign-in page, so one link covers both.
 */
export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-950 px-4 py-12">
      <div className="w-full max-w-md">
        <p className="font-display text-3xl font-semibold uppercase leading-none text-white">
          Tri<span className="text-orange-500">Log</span>
        </p>
        <p className="meta mt-8">404</p>
        <h1 className="mt-2 text-2xl font-medium text-white">That page doesn&apos;t exist</h1>
        <Link href="/" className="btn btn-secondary mt-6">
          Back to TriLog
        </Link>
      </div>
    </main>
  );
}
