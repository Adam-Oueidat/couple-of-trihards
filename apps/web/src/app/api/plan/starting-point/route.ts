import { NextRequest, NextResponse } from "next/server";
import { defaultLimiter, isDateNear } from "@trihards/core";
import { isAuthFailure, requireAuth } from "@/lib/auth";
import { withLimit } from "@/lib/api";
import { buildStartingPoint } from "@/lib/plan-drafts";


/** GET /api/plan/starting-point?start=YYYY-MM-DD — what a new plan would build from. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth();
  if (isAuthFailure(auth)) return auth;
  const limited = await withLimit(defaultLimiter(), auth.userId);
  if (limited) return limited;

  const start = new URL(request.url).searchParams.get("start") ?? "";
  // A real date, and one a plan could plausibly start on.
  if (!isDateNear(start, 400, 800)) {
    return NextResponse.json({ error: "start must be YYYY-MM-DD" }, { status: 400 });
  }
  const { view } = await buildStartingPoint(auth, start);
  return NextResponse.json(view);
}
