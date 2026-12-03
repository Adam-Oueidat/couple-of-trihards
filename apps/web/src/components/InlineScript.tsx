"use client";

/**
 * An inline script that runs once, during HTML parsing, before first paint —
 * and that React does not complain about on the client.
 *
 * React warns ("Encountered a script tag while rendering React component") when
 * a render produces a <script>, because scripts it inserts never execute. The
 * Next 16 guide (docs/01-app/02-guides/preventing-flash-before-hydration.md)
 * resolves it by rendering the real `text/javascript` script on the server and
 * an inert `text/plain` one on the client; `suppressHydrationWarning` lets the
 * DOM keep the server's version. It has to be a Client Component so the client
 * render takes the `text/plain` branch: rendered from a Server Component the
 * check would only ever see the server.
 */
export function InlineScript({ html }: { html: string }) {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
