import { redirect } from "next/navigation";
import { resolveSession } from "@/lib/auth";
import { ActivateForm } from "./ActivateForm";

export default async function ActivatePage() {
  const resolved = await resolveSession();
  if (!resolved) redirect("/");
  if (resolved.license) redirect("/dashboard");

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-950 px-4 py-12">
      <div className="w-full max-w-md">
        <p className="mb-8 font-display text-3xl font-semibold uppercase leading-none text-white">
          Tri<span className="text-orange-500">Log</span>
        </p>
        <div className="rounded-2xl border border-gray-700 bg-gray-900 p-6 sm:p-8">
          <h1 className="text-xl font-medium text-white">Activate your access</h1>
          <p className="mb-6 mt-2 text-sm text-gray-400">
            TriLog is invite-only. Paste the license key you were given to continue.
          </p>
          <ActivateForm />
        </div>
      </div>
    </main>
  );
}
