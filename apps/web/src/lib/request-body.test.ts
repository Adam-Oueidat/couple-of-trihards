import { describe, expect, it } from "vitest";
import { BodyTooLargeError, readFormData, readJson } from "./request-body";

function streamed(chunks: string[]): Request {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const s of chunks) c.enqueue(enc.encode(s));
      c.close();
    },
  });
  // No Content-Length: the body arrives as a stream of unknown size.
  return new Request("http://localhost/x", { method: "POST", body, duplex: "half" } as RequestInit);
}

describe("readJson", () => {
  it("parses a body within the limit", async () => {
    await expect(readJson(streamed(['{"a":', "1}"]), 100)).resolves.toEqual({ a: 1 });
  });

  it("stops a body with no Content-Length at the limit", async () => {
    await expect(readJson(streamed(["x".repeat(60), "x".repeat(60)]), 100)).rejects.toBeInstanceOf(
      BodyTooLargeError,
    );
  });

  it("refuses a declared length over the limit before reading", async () => {
    const req = new Request("http://localhost/x", {
      method: "POST",
      body: "{}",
      headers: { "content-length": "5000" },
    });
    await expect(readJson(req, 100)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it("rejects malformed JSON like request.json() does", async () => {
    await expect(readJson(streamed(["{"]), 100)).rejects.toBeInstanceOf(SyntaxError);
  });
});

describe("readFormData", () => {
  it("parses multipart within the limit and refuses past it", async () => {
    const form = new FormData();
    form.set("file", new File(["hello"], "plan.txt", { type: "text/plain" }));
    // Encoded once up front: a FormData body handed straight to Request is
    // produced by undici's own generator, which does not take a cancel well.
    const encoded = new Response(form);
    const type = encoded.headers.get("content-type")!;
    const bytes = new Uint8Array(await encoded.arrayBuffer());
    const make = () =>
      new Request("http://localhost/x", { method: "POST", body: bytes, headers: { "content-type": type } });
    const parsed = await readFormData(make(), 10_000);
    expect((parsed.get("file") as File).name).toBe("plan.txt");
    await expect(readFormData(make(), 50)).rejects.toBeInstanceOf(BodyTooLargeError);
  });
});
