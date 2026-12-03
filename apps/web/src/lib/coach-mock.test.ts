import { describe, expect, it } from "vitest";
import {
  chunkMockReply,
  MOCK_CHUNK_DELAY_MS,
  MOCK_NOTICE,
  MOCK_REPLY_IDS,
  MOCK_SLOW_FIRST_CHUNK_MS,
  mockReplyText,
  parseMockTriggers,
  planMockReply,
  selectMockReply,
  stripMockTriggers,
} from "./coach-mock";

describe("mock coach reply selection", () => {
  it("picks a reply by keyword", () => {
    expect(selectMockReply("What does my week look like?")).toBe("week");
    expect(selectMockReply("Can you explain why my pace stalled")).toBe("long");
    expect(selectMockReply("How do I improve my FTP")).toBe("structured");
  });

  it("matches whole words, case-insensitively", () => {
    expect(selectMockReply("WEEK")).toBe("week");
    expect(selectMockReply("weekend plans")).toBe("short");
  });

  it("falls back to the short reply", () => {
    expect(selectMockReply("Should I run tomorrow")).toBe("short");
    expect(selectMockReply("/slow")).toBe("short");
  });

  it("ignores trigger words when matching", () => {
    expect(selectMockReply("/cutoff my week")).toBe("week");
  });
});

describe("mock coach replies", () => {
  it("every reply opens with the mock notice", () => {
    for (const id of MOCK_REPLY_IDS) {
      expect(mockReplyText(id).startsWith(MOCK_NOTICE)).toBe(true);
    }
  });

  it("covers the UI cases: a table, lists, a heading and a long answer", () => {
    expect(mockReplyText("week")).toMatch(/^\| Day \| Session \| Duration \|$/m);
    expect(mockReplyText("structured")).toMatch(/^## /m);
    expect(mockReplyText("structured")).toMatch(/^- \*\*/m);
    expect(mockReplyText("structured")).toMatch(/^1\. /m);
    expect(mockReplyText("long").split(/\s+/).length).toBeGreaterThan(300);
  });

  it("has no emoji or exclamation marks", () => {
    for (const id of MOCK_REPLY_IDS) {
      expect(mockReplyText(id)).not.toMatch(/!|\p{Extended_Pictographic}/u);
    }
  });
});

describe("chunkMockReply", () => {
  it("reassembles to the exact original text", () => {
    for (const id of MOCK_REPLY_IDS) {
      const text = mockReplyText(id);
      const chunks = chunkMockReply(text);
      expect(chunks.join("")).toBe(text);
      expect(chunks.length).toBeGreaterThan(10);
    }
  });

  it("keeps leading and trailing whitespace", () => {
    const text = "\n  two words \n\n| a | b |\n";
    expect(chunkMockReply(text).join("")).toBe(text);
    expect(chunkMockReply("")).toEqual([]);
  });

  it("cuts into groups of at most three words", () => {
    for (const chunk of chunkMockReply(mockReplyText("long"))) {
      expect(chunk.trim().split(/\s+/).length).toBeLessThanOrEqual(3);
    }
  });
});

describe("mock coach triggers", () => {
  it("finds each trigger as its own word", () => {
    expect(parseMockTriggers("hello /error")).toEqual({ error: true, cutoff: false, slow: false });
    expect(parseMockTriggers("/CUTOFF please")).toEqual({ error: false, cutoff: true, slow: false });
    expect(parseMockTriggers("/slow /cutoff")).toEqual({ error: false, cutoff: true, slow: true });
  });

  it("ignores lookalikes", () => {
    expect(parseMockTriggers("no triggers here")).toEqual({ error: false, cutoff: false, slow: false });
    expect(parseMockTriggers("a/error b /slower /errors")).toEqual({
      error: false,
      cutoff: false,
      slow: false,
    });
  });

  it("strips triggers from the message", () => {
    expect(stripMockTriggers("/slow my week /cutoff")).toBe("my week");
  });

  it("plans the stream from the triggers", () => {
    const plain = planMockReply("my week");
    expect(plain.firstDelayMs).toBe(MOCK_CHUNK_DELAY_MS);
    expect(plain.failAfterChunks).toBeNull();
    expect(plain.chunks.join("")).toBe(plain.reply);

    const slow = planMockReply("/slow my week");
    expect(slow.firstDelayMs).toBe(MOCK_SLOW_FIRST_CHUNK_MS);

    const cutoff = planMockReply("/cutoff my week");
    expect(cutoff.failAfterChunks).toBe(Math.ceil(cutoff.chunks.length / 2));
    expect(cutoff.failAfterChunks).toBeLessThan(cutoff.chunks.length);
  });

  it("keeps the chunk delay between 15 and 30 ms", () => {
    expect(MOCK_CHUNK_DELAY_MS).toBeGreaterThanOrEqual(15);
    expect(MOCK_CHUNK_DELAY_MS).toBeLessThanOrEqual(30);
  });
});
