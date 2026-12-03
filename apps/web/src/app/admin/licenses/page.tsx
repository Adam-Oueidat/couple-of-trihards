import { desc, eq } from "drizzle-orm";
import { getDb, licenses, users } from "@trihards/db";
import { GenerateLicensesForm } from "./GenerateLicensesForm";
import { RevokeLicenseButton } from "./RevokeLicenseButton";
import { pruneExpiredLicenses } from "./actions";

function expiresInText(expiresAt: number | null): string {
  if (expiresAt === null) return "—";
  const seconds = expiresAt - Math.floor(Date.now() / 1000);
  if (seconds <= 0) return "expired";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

// Stat cards are numbers: a label and a figure in primary text. The status
// colour lives on the dot in the table below, not on the figure.
function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-[14px] border border-gray-700 bg-gray-900 p-5">
      <div className="label">{label}</div>
      <div className="mt-2 font-data text-2xl tabular-nums text-white">{value}</div>
    </div>
  );
}

export default async function AdminLicensesPage() {
  const db = getDb();
  await pruneExpiredLicenses(db);

  const rows = await db
    .select({
      id: licenses.id,
      keyPrefix: licenses.keyPrefix,
      boundUserId: licenses.boundUserId,
      expiresAt: licenses.expiresAt,
      createdAt: licenses.createdAt,
      boundAthleteId: users.stravaAthleteId,
      boundName: users.displayName,
    })
    .from(licenses)
    .leftJoin(users, eq(users.id, licenses.boundUserId))
    .orderBy(desc(licenses.createdAt));

  const bound = rows.filter((r) => r.boundUserId).length;
  const unredeemed = rows.length - bound;

  return (
    <section className="space-y-6">
      <div className="flex items-start justify-between gap-6">
        <div>
          <h2 className="font-display text-4xl font-semibold uppercase leading-none text-white">Licenses</h2>
          <p className="mt-3 max-w-xl text-sm text-gray-400">
            Unredeemed keys expire automatically. Bound keys are permanent
            until you revoke them. The plaintext is shown once at creation and
            never persisted to the database.
          </p>
        </div>
        <GenerateLicensesForm />
      </div>

      <div className="grid grid-cols-3 gap-3">
        <StatCard label="Bound users" value={bound} />
        <StatCard label="Unredeemed" value={unredeemed} />
        <StatCard label="Total" value={rows.length} />
      </div>

      <div className="overflow-hidden rounded-[14px] border border-gray-700 bg-gray-900">
        {rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-sm text-gray-400">No licenses yet</p>
            <p className="mt-1 text-xs text-gray-500">
              Use &ldquo;Generate&rdquo; above to mint your first batch
            </p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-gray-700 bg-gray-950/60">
              <tr className="text-left text-xs text-gray-500">
                <th className="px-4 py-3 font-medium">Key</th>
                <th className="px-4 py-3 font-medium">Bound to</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Expires</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-700">
              {rows.map((r) => {
                const isBound = !!r.boundUserId;
                return (
                  <tr
                    key={r.id}
                    className="transition-colors hover:bg-gray-800/50"
                  >
                    <td className="px-4 py-3 font-mono text-gray-200">
                      {r.keyPrefix}
                      <span className="text-gray-600">-…-…-…</span>
                    </td>
                    <td className="px-4 py-3 text-gray-300">
                      {isBound ? (
                        <>
                          <span className="text-white">
                            {r.boundName ?? "(unnamed)"}
                          </span>
                          <span className="meta ml-2">
                            athlete {r.boundAthleteId}
                          </span>
                        </>
                      ) : (
                        <span className="text-gray-600">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="tag gap-2 text-gray-300">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${isBound ? "bg-[var(--ok)]" : "bg-[var(--warn)]"}`}
                          aria-hidden
                        />
                        {isBound ? "In use" : "Unredeemed"}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-data text-xs tabular-nums text-gray-400">
                      {expiresInText(r.expiresAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <RevokeLicenseButton
                        licenseId={r.id}
                        keyPrefix={r.keyPrefix}
                        boundLabel={
                          isBound
                            ? `${r.boundName ?? "(unnamed)"} (athlete ${r.boundAthleteId})`
                            : null
                        }
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
