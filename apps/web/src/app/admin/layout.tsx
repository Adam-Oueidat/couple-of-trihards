import Link from "next/link";
import { redirect } from "next/navigation";
import { isAdminAthlete, resolveSession } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const resolved = await resolveSession();
  if (!resolved) redirect("/");
  if (!isAdminAthlete(resolved.stravaAthleteId)) redirect("/dashboard");

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <header className="border-b border-gray-700 bg-gray-950">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link href="/dashboard" className="btn btn-quiet btn-sm">
              ← Dashboard
            </Link>
            <div className="h-5 w-px bg-gray-700" />
            <h1 className="text-base font-medium leading-none text-white">Admin console</h1>
          </div>
          <span className="meta">
            Athlete {resolved.stravaAthleteId}
          </span>
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-4 py-8">{children}</main>
    </div>
  );
}
