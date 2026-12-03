/**
 * A stand-in coach for `pnpm dev:mock` when no ANTHROPIC_API_KEY is set.
 *
 * Without a key every chat turn fails, so the chat UI cannot be looked at or
 * tested locally. /api/chat answers from here instead, through the same
 * streamed response, so the panel sees exactly what it would from the real
 * coach: plain text arriving in small pieces, then the stream closing.
 *
 * Everything here is pure. The route owns the timing, the abort handling and
 * the persistence; this module only decides what to say and how to cut it up.
 * The gate (devMockEnabled() and no key) lives in the route.
 *
 * Trigger words in the athlete's message make UI states reproducible:
 *   /error   the request fails with a 500 before anything streams
 *   /cutoff  about half the reply streams, then the stream errors
 *   /slow    a long pause before the first chunk
 */

export const MOCK_NOTICE = "Mock coach (no API key set).";

/** Pause between chunks: short enough to read, long enough to see streaming. */
export const MOCK_CHUNK_DELAY_MS = 22;
/** Pause before the first chunk when the message contains /slow. */
export const MOCK_SLOW_FIRST_CHUNK_MS = 4000;

export type MockReplyId = "short" | "structured" | "week" | "long";

export interface MockTriggers {
  error: boolean;
  cutoff: boolean;
  slow: boolean;
}

export interface MockPlan {
  replyId: MockReplyId;
  triggers: MockTriggers;
  /** The full reply. Joining `chunks` gives exactly this. */
  reply: string;
  chunks: string[];
  /** Pause before the first chunk. */
  firstDelayMs: number;
  /** Pause before every later chunk. */
  chunkDelayMs: number;
  /** With /cutoff, the stream errors after this many chunks; otherwise null. */
  failAfterChunks: number | null;
}

const REPLIES: Record<MockReplyId, string> = {
  short: `${MOCK_NOTICE} Keep tomorrow's run easy and conversational, around 45 minutes in zone 2. If your legs still feel heavy from the weekend, cut it to 30 minutes rather than pushing the pace.`,

  structured: `${MOCK_NOTICE}

## Building your bike threshold

Your recent rides show plenty of steady volume but very little time near threshold. Two focused sessions a week will move your FTP more than adding hours.

- **Keep one long ride.** Hold it in zone 2 so it builds the aerobic base without eating into recovery.
- **Add one threshold session.** Intervals at 95 to 100 percent of FTP, with short recoveries, are the main lever.
- **Protect the day after.** Make it an easy spin or a swim so the next quality session lands on fresh legs.

### This week's threshold session

1. Warm up for 15 minutes, finishing with three 1-minute high-cadence efforts.
2. Ride 3 x 10 minutes at 95 percent of FTP with 5 minutes easy between.
3. Cool down for 10 minutes and note your average power and heart rate for each interval.

If the third interval drops more than 5 percent below the first, start the next session at 92 percent.`,

  week: `${MOCK_NOTICE}

Here is an outline for the next three days, built around Saturday's long ride.

| Day | Session | Duration |
| --- | --- | --- |
| Thursday | Swim: 6 x 200 m steady with 20 s rest | 45 min |
| Friday | Rest, or 20 min easy spin | 0 to 20 min |
| Saturday | Long ride in zone 2, last 20 min at race effort | 3 h |

Fuel the long ride as you would on race day: 60 to 80 grams of carbohydrate an hour, starting in the first 30 minutes.`,

  long: `${MOCK_NOTICE}

The short answer is that your easy runs are not easy enough, and that is why your pace at a given heart rate has stalled over the last six weeks. Most of your runs labelled easy sit in the upper half of zone 2 or drift into zone 3 by the final third. That is a comfortable effort, which is exactly the problem: it is too hard to build the aerobic base and too easy to bring a real training effect on its own.

Aerobic adaptation comes mostly from time spent at a genuinely low intensity. At that effort your heart and muscles do a lot of work, but the session costs very little in recovery, so you can repeat it often. When easy runs creep up into the grey zone, each one costs more, the week as a whole feels heavier, and the sessions that are meant to be hard end up a little flatter than they should be. Over a few weeks that shows up as a plateau rather than an injury, which is why it is easy to miss.

There is also a triathlon-specific reason to be strict about this. You are not only a runner. Every run sits on top of swims and rides, and the fatigue from all three adds up. A run that would be fine for a single-sport athlete can be the one that tips your week from productive into tired. Keeping the easy days truly easy is what lets you absorb the bike volume you need for a long-course race.

For the next three weeks, cap your easy runs at the top of zone 2 by heart rate, not by pace. Expect to run 20 to 40 seconds per kilometre slower than you are used to, and walk the hills if that is what it takes to stay under the cap. It will feel too slow at first. That is fine.

Keep one quality run a week, either intervals or a tempo, and make it properly hard. The contrast is the point: very easy most of the time, genuinely hard once, and very little in between.

At the end of the three weeks, run the same flat route at the same capped heart rate and compare the pace with today. If the base is building, you should see the pace at that heart rate start to come down again. If it has not moved, we will look at sleep, fuelling and the total weekly load before changing anything else.`,
};

/** Checked in order; the first reply with a matching keyword wins. */
const KEYWORDS: [MockReplyId, string[]][] = [
  ["week", ["week", "plan", "schedule", "table", "outline"]],
  ["long", ["why", "explain", "long", "detail", "plateau"]],
  ["structured", ["improve", "tips", "how", "threshold", "ftp", "structure", "list"]],
];

const TRIGGER_PATTERN = /(^|\s)\/(error|cutoff|slow)(?=\s|$)/gi;

/** Which test triggers the message contains. */
export function parseMockTriggers(message: string): MockTriggers {
  const found = new Set(
    [...message.matchAll(TRIGGER_PATTERN)].map((m) => m[2].toLowerCase()),
  );
  return {
    error: found.has("error"),
    cutoff: found.has("cutoff"),
    slow: found.has("slow"),
  };
}

/** The message with trigger words removed, for keyword matching. */
export function stripMockTriggers(message: string): string {
  return message.replace(TRIGGER_PATTERN, " ").trim();
}

/** Pick a reply by simple keyword matching, falling back to the short one. */
export function selectMockReply(message: string): MockReplyId {
  const words = new Set(
    stripMockTriggers(message).toLowerCase().match(/[a-z0-9]+/g) ?? [],
  );
  for (const [id, keywords] of KEYWORDS) {
    if (keywords.some((k) => words.has(k))) return id;
  }
  return "short";
}

export function mockReplyText(id: MockReplyId): string {
  return REPLIES[id];
}

export const MOCK_REPLY_IDS = Object.keys(REPLIES) as MockReplyId[];

/**
 * Cut text into word-sized groups of one to three words, keeping every
 * character (whitespace and newlines included), so joining the chunks gives
 * back the original exactly.
 */
export function chunkMockReply(text: string): string[] {
  const tokens = text.match(/^\s+|\S+\s*/g) ?? [];
  const chunks: string[] = [];
  const sizes = [1, 2, 3, 2];
  let i = 0;
  let n = 0;
  while (i < tokens.length) {
    const size = sizes[n++ % sizes.length];
    chunks.push(tokens.slice(i, i + size).join(""));
    i += size;
  }
  return chunks;
}

/** Everything the route needs to answer one message. */
export function planMockReply(message: string): MockPlan {
  const triggers = parseMockTriggers(message);
  const replyId = selectMockReply(message);
  const reply = mockReplyText(replyId);
  const chunks = chunkMockReply(reply);
  return {
    replyId,
    triggers,
    reply,
    chunks,
    firstDelayMs: triggers.slow ? MOCK_SLOW_FIRST_CHUNK_MS : MOCK_CHUNK_DELAY_MS,
    chunkDelayMs: MOCK_CHUNK_DELAY_MS,
    failAfterChunks: triggers.cutoff ? Math.ceil(chunks.length / 2) : null,
  };
}
