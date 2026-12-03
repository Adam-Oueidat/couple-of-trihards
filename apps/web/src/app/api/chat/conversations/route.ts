import { NextResponse } from "next/server";
import { defaultLimiter } from "@trihards/core";
import { isAuthFailure, requireAuth } from "@/lib/auth";
import { withLimit } from "@/lib/api";
import { listConversations } from "@/lib/chat";

// The athlete's past conversations, newest first, for the chat panel's history
// list. Each one is read back through /api/chat/history?conversation_id=…
export async function GET() {
  const auth = await requireAuth();
  if (isAuthFailure(auth)) return auth;
  const limited = await withLimit(defaultLimiter(), auth.userId);
  if (limited) return limited;

  const conversations = await listConversations(auth.userId, 50);
  return NextResponse.json({ conversations });
}
