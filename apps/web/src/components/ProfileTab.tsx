"use client";

import Link from "next/link";
import type { RunThreshold } from "@trihards/core";
import { FitnessProfile } from "./FitnessProfile";
import { GoalsCard } from "./GoalsCard";
import { ThresholdsCard } from "./FeedTab";
import { LogoutButton } from "./LogoutButton";
import { NotesCard } from "./NotesCard";
import { ThemeToggle } from "./ThemeToggle";

interface Props {
  athlete: { firstname: string; lastname: string; profile: string };
  runThreshold: RunThreshold | null;
  isAdmin: boolean;
}

/**
 * Everything about the athlete rather than their training: the numbers the
 * sessions are pitched at, the physiology Strava holds, what they are aiming
 * for, and what the coach remembers them saying. Account actions live here
 * too, which keeps the sidebar to navigation.
 */
export function ProfileTab({ athlete, runThreshold, isAdmin }: Props) {
  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center gap-4 rounded-[14px] border border-gray-700 bg-gray-900 p-5">
        {athlete.profile ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={athlete.profile}
            alt=""
            className="h-14 w-14 rounded-full border border-gray-700"
          />
        ) : (
          <span
            className="flex h-14 w-14 items-center justify-center rounded-full border border-gray-700 bg-gray-800 text-xl font-medium text-white"
            aria-hidden
          >
            {athlete.firstname[0]}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xl font-medium leading-tight text-white">
            {athlete.firstname} {athlete.lastname}
          </p>
          <p className="mt-1 text-sm text-gray-500">Connected with Strava</p>
        </div>
        <div className="flex items-center gap-2">
          {/* The sidebar carries the toggle on larger screens. */}
          <div className="md:hidden">
            <ThemeToggle />
          </div>
          {isAdmin && (
            <Link
              href="/admin/licenses"
              className="btn btn-secondary"
            >
              Admin
            </Link>
          )}
          <LogoutButton />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <ThresholdsCard runThreshold={runThreshold} showWeight />
          <FitnessProfile bodyStats={false} />
        </div>
        <div className="space-y-6 lg:sticky lg:top-6 lg:self-start">
          <GoalsCard />
          <NotesCard />
        </div>
      </div>

      <p className="text-center text-xs text-gray-500">
        <Link href="/privacy" className="underline-offset-2 hover:text-gray-300 hover:underline">
          Privacy, and what TriLog stores about you
        </Link>
      </p>
    </div>
  );
}
