import { NextRequest, NextResponse } from "next/server";
import { readJson } from "@/lib/request-body";
import { analyzeLimiter, defaultLimiter, parseDraftEdit, parseRevisionRequest } from "@trihards/core";
import { isAuthFailure, requireAuth } from "@/lib/auth";
import { withLimit } from "@/lib/api";
import { discardDraft, editDraft, insistDraft, reviseDraft, revertDraft, saveDraft } from "@/lib/plan-drafts";
import { getActiveTrainingPlan, listTrainingPlans } from "@/lib/training-plans";
import { UserFacingError, userMessage } from "@/lib/user-facing-error";

/**
 * The response for an error from the drafts library: its own message when it
 * was written for the athlete (409), otherwise a generic one (500) with the
 * real error logged, never a database or Strava message on the page.
 */
function failure(err: unknown, fallback: string, draftId: string) {
  return NextResponse.json(
    { error: userMessage(err, fallback, { draftId }) },
    { status: err instanceof UserFacingError ? 409 : 500 },
  );
}

/**
 * POST /api/plan/drafts/:id with { action: "save" | "discard" | "revise" | "insist" | "back" }.
 * Saving makes the draft the athlete's plan and returns it the way the upload
 * route does, so the Plan page swaps it in without a reload. Revise
 * ({ feedback, insist? }) asks the coach to change the draft and returns the
 * new pending version (202); insist redoes a revision the coach pushed back
 * on, as the athlete asked it; back drops a revision and returns the version
 * before it. Edit ({ sessionId, edit: "move" | "delete" | "retime", date?,
 * durationMin? }) changes one session by hand, with no model call, and returns
 * the draft as it now stands.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (isAuthFailure(auth)) return auth;
  const limited = await withLimit(defaultLimiter(), auth.userId);
  if (limited) return limited;

  const { id } = await params;
  const body = await readJson(request).catch(() => ({}));
  if (body?.action === "discard") {
    return (await discardDraft(auth.userId, id))
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (body?.action === "revise" || body?.action === "insist") {
    // One of the expensive calls: shares the analysis budget.
    const expensive = await withLimit(analyzeLimiter(), auth.userId);
    if (expensive) return expensive;
    let feedback = "";
    if (body.action === "revise") {
      // The validator's messages are written for the athlete.
      try {
        ({ feedback } = parseRevisionRequest(body));
      } catch (err) {
        return NextResponse.json({ error: err instanceof Error ? err.message : "Invalid request" }, { status: 400 });
      }
    }
    try {
      if (body.action === "insist") return NextResponse.json(await insistDraft(auth, id), { status: 202 });
      return NextResponse.json(await reviseDraft(auth, id, feedback, false), { status: 202 });
    } catch (err) {
      return failure(err, "Could not revise the draft. Try again.", id);
    }
  }
  if (body?.action === "edit") {
    let edit;
    try {
      edit = parseDraftEdit(body);
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : "Invalid request" }, { status: 400 });
    }
    try {
      return NextResponse.json(await editDraft(auth, id, edit));
    } catch (err) {
      return failure(err, "Could not change the draft. Try again.", id);
    }
  }
  if (body?.action === "back") {
    try {
      return NextResponse.json(await revertDraft(auth.userId, id));
    } catch (err) {
      return failure(err, "Could not go back. Try again.", id);
    }
  }
  if (body?.action !== "save") {
    return NextResponse.json({ error: "action must be save, discard, revise, insist, edit or back" }, { status: 400 });
  }
  try {
    await saveDraft(auth.userId, id);
  } catch (err) {
    return failure(err, "Could not save the draft. Try again.", id);
  }
  const [active, plans] = await Promise.all([getActiveTrainingPlan(auth.userId), listTrainingPlans(auth.userId)]);
  return NextResponse.json({ plan: active?.plan ?? null, summary: active?.summary ?? null, plans });
}
