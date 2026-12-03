"use client";

import { useState, useTransition } from "react";
import { generateLicenses } from "./actions";

const COUNT_OPTIONS = [1, 5, 10] as const;

export function GenerateLicensesForm() {
  const [count, setCount] = useState<number>(5);
  const [pending, startTransition] = useTransition();
  const [justMinted, setJustMinted] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  function onGenerate() {
    setCopied(false);
    startTransition(async () => {
      const keys = await generateLicenses(count);
      setJustMinted(keys);
    });
  }

  function onCopy() {
    navigator.clipboard.writeText(justMinted.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="flex flex-col items-end gap-3">
      <div className="flex items-center gap-2">
        <div className="inline-flex items-center rounded-lg border border-gray-700 bg-gray-950 p-0.5" role="radiogroup" aria-label="How many keys">
          {COUNT_OPTIONS.map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={count === n}
              onClick={() => setCount(n)}
              disabled={pending}
              className={`flex h-7 w-9 cursor-pointer items-center justify-center rounded-md font-data text-sm tabular-nums transition-colors ${
                count === n ? "bg-gray-800 text-white" : "text-gray-500 hover:text-white"
              }`}
            >
              {n}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={pending}
          className="btn btn-primary"
        >
          {pending ? "Generating…" : `Generate ${count === 1 ? "key" : "keys"}`}
        </button>
      </div>

      {justMinted.length > 0 ? (
        <div className="w-full min-w-[280px] max-w-md rounded-[14px] border border-yellow-500/40 bg-gray-900 p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-medium text-yellow-400">
              Copy now — keys won&rsquo;t be shown again and expire in 5 minutes
              if unused
            </p>
            <button type="button" onClick={onCopy} className="btn btn-secondary btn-sm shrink-0">
              {copied ? "Copied" : "Copy all"}
            </button>
          </div>
          <ul className="mt-3 space-y-1 font-mono text-xs text-gray-200">
            {justMinted.map((k) => (
              <li
                key={k}
                className="select-all break-all rounded-md bg-gray-800 px-2 py-1"
              >
                {k}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
