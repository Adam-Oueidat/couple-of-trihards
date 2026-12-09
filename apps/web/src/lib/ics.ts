import { shiftDays, type PlannedSession, type TrainingDiscipline } from "@trihards/core";
import type { CustomWorkout } from "@trihards/db";

/**
 * The athlete's calendar as an iCalendar (RFC 5545) document, for the
 * subscription feed Apple Calendar, Google Calendar and Outlook poll.
 *
 * Every session is an all-day event: the plan dates sessions, it does not time
 * them. Each event's UID is derived from the session's id, which is fixed when
 * the plan is built and survives moves and edits, so a session dragged to
 * another day moves in the subscriber's calendar instead of appearing twice.
 */

const PRODID = "-//TriLog//Training calendar//EN";
const UID_DOMAIN = "trilog";

const SPORT: Record<TrainingDiscipline, string> = {
  swim: "Swim",
  ride: "Ride",
  run: "Run",
  strength: "Strength",
};

const SESSION_TYPE: Record<PlannedSession["type"], string> = {
  easy: "Easy",
  intervals: "Intervals",
  tempo: "Tempo",
  long: "Long",
  time_trial: "Time trial",
  race: "Race",
};

export interface CalendarFeedInput {
  sessions: PlannedSession[];
  workouts: CustomWorkout[];
  /** Per-athlete part of every UID (see feedUidScope); letters, digits and dashes. */
  uidScope: string;
  /** Link back to the calendar, attached to every event. */
  calendarUrl: string;
  /** Stamp for DTSTAMP; injectable so tests are deterministic. */
  now?: Date;
}

function formatAmount(km: number | null | undefined, minutes: number | null | undefined): string {
  const parts: string[] = [];
  if (km && km > 0) parts.push(`${Number(km.toFixed(2))} km`);
  if (minutes && minutes > 0) parts.push(`${Math.round(minutes)} min`);
  return parts.join(", ");
}

/** RFC 5545 §3.3.11: backslash, semicolon and comma are escaped; newlines become \n. */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * RFC 5545 §3.1: content lines are folded at 75 octets, continuation lines
 * starting with a single space. Folding counts UTF-8 bytes and never splits a
 * character, so names with accents or emoji survive intact.
 */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > limit) {
      out.push(current);
      current = "";
      bytes = 0;
      limit = 74; // the leading space takes one octet
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}

function icsDate(date: string): string {
  return date.replace(/-/g, "");
}

function icsTimestamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

interface EventFields {
  uid: string;
  date: string;
  summary: string;
  description: string[];
  url: string;
  stamp: string;
}

function event(e: EventFields): string[] {
  const lines = [
    "BEGIN:VEVENT",
    `UID:${e.uid}`,
    `DTSTAMP:${e.stamp}`,
    `DTSTART;VALUE=DATE:${icsDate(e.date)}`,
    `DTEND;VALUE=DATE:${icsDate(shiftDays(e.date, 1))}`,
    `SUMMARY:${escapeText(e.summary)}`,
  ];
  const description = e.description.filter(Boolean).join("\n");
  if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
  lines.push(`URL:${e.url}`, "TRANSP:TRANSPARENT", "END:VEVENT");
  return lines;
}

function sessionEvent(s: PlannedSession, scope: string, url: string, stamp: string): string[] {
  const amount = formatAmount(s.km, s.durationMin);
  const title = `${SPORT[s.discipline]}: ${s.name}${amount ? ` (${amount})` : ""}`;
  return event({
    uid: `session-${s.id}.${scope}@${UID_DOMAIN}`,
    date: s.date,
    summary: s.skipped ? `Skipped: ${title}` : title,
    description: [
      `${SESSION_TYPE[s.type] ?? s.type} session`,
      s.notes ?? "",
      s.skipped ? `Skipped${s.skipReason ? `: ${s.skipReason}` : ""}` : "",
      s.movedFrom ? `Moved from ${s.movedFrom}${s.moveReason ? `: ${s.moveReason}` : ""}` : "",
    ],
    url,
    stamp,
  });
}

function workoutEvent(w: CustomWorkout, scope: string, url: string, stamp: string): string[] {
  const amount = formatAmount(w.distanceKm, w.durationMin);
  return event({
    uid: `workout-${w.id}.${scope}@${UID_DOMAIN}`,
    date: w.date,
    summary: `${SPORT[w.discipline]}: ${w.name}${amount ? ` (${amount})` : ""}`,
    description: [w.notes ?? ""],
    url,
    stamp,
  });
}

export function buildCalendarFeed(input: CalendarFeedInput): string {
  const stamp = icsTimestamp(input.now ?? new Date());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:TriLog training",
    "X-WR-CALDESC:Your TriLog training plan and workouts",
    // Hints for how often to re-fetch. Apple and Outlook read these; Google
    // keeps its own schedule.
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const s of input.sessions) {
    if (s.hidden) continue;
    lines.push(...sessionEvent(s, input.uidScope, input.calendarUrl, stamp));
  }
  for (const w of input.workouts) {
    lines.push(...workoutEvent(w, input.uidScope, input.calendarUrl, stamp));
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
