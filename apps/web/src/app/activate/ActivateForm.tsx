"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export function ActivateForm() {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus the field imperatively on mount instead of the autoFocus prop, which
  // steals focus on page load and disorients screen-reader users.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/license/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: key.trim() }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "Activation failed");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <input
        ref={inputRef}
        type="text"
        value={key}
        onChange={(e) => setKey(e.target.value)}
        aria-label="License key"
        placeholder="LIC-XXXX-XXXX-XXXX"
        className="h-11 w-full rounded-lg border border-gray-700 bg-gray-800 px-3 font-data text-base text-white placeholder-gray-600 transition-colors focus:border-orange-500 focus:outline-none"
        required
      />
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
      <button
        type="submit"
        disabled={submitting || key.trim().length === 0}
        className="btn btn-primary btn-lg w-full"
      >
        {submitting ? "Activating…" : "Activate"}
      </button>
    </form>
  );
}
