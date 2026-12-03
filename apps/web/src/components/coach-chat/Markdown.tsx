"use client";

import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

// The coach writes Markdown. It is rendered without rehype-raw, so any raw
// HTML in a reply stays inert text, and react-markdown's default urlTransform
// drops javascript: and other unsafe link targets.
//
// Every element is styled by hand for a 420px panel: no big headings, tight
// lists, tables that scroll sideways inside the reply instead of widening it.
// Half-written Markdown mid-stream is harmless: an unclosed `**` or table row
// renders as literal text until the rest arrives.

const heading = "text-sm font-medium text-white";

const components: Components = {
  p: ({ children }) => <p>{children}</p>,
  h1: ({ children }) => <h3 className={heading}>{children}</h3>,
  h2: ({ children }) => <h3 className={heading}>{children}</h3>,
  h3: ({ children }) => <h4 className={heading}>{children}</h4>,
  h4: ({ children }) => <h5 className={heading}>{children}</h5>,
  h5: ({ children }) => <h6 className={heading}>{children}</h6>,
  h6: ({ children }) => <h6 className={heading}>{children}</h6>,
  ul: ({ children }) => (
    <ul className="list-disc space-y-1 pl-5 marker:text-gray-500 [&_ul]:list-[circle]">{children}</ul>
  ),
  ol: ({ children, start }) => (
    <ol start={start} className="list-decimal space-y-1 pl-5 marker:text-gray-500">
      {children}
    </ol>
  ),
  // A loose list wraps each item in <p>; nested lists sit 4px under their item.
  li: ({ children }) => (
    <li className="pl-0.5 [&>ol]:mt-1 [&>p+p]:mt-1 [&>ul]:mt-1">{children}</li>
  ),
  strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => <del className="text-gray-500">{children}</del>,
  a: ({ children, href }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-gray-300 underline decoration-gray-500 underline-offset-2 transition-colors duration-150 ease-[var(--ease-out)] hover:text-white hover:decoration-current"
    >
      {children}
    </a>
  ),
  // Inline code. Fenced blocks are reset by the `pre` rule below.
  code: ({ children }) => (
    <code className="rounded-md bg-gray-800 px-1 py-0.5 font-data text-[13px] text-white">{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-lg bg-gray-800 px-3 py-2 font-data text-xs leading-5 text-white [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-xs">
      {children}
    </pre>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-gray-700 pl-3 text-gray-400 [&>*+*]:mt-2">{children}</blockquote>
  ),
  hr: () => <hr className="border-gray-700" />,
  // No remote images in the coach's replies: show the alt text as a link.
  img: ({ alt, src }) =>
    typeof src === "string" && src ? (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="text-gray-300 underline decoration-gray-500 underline-offset-2"
      >
        {alt || "Image"}
      </a>
    ) : null,
  table: ({ children }) => (
    <div className="max-w-full overflow-x-auto">
      <table className="min-w-full border-collapse text-[13px] leading-5">{children}</table>
    </div>
  ),
  th: ({ children, style }) => (
    <th
      style={style}
      className="border-b border-gray-700 px-2 py-1.5 text-left align-bottom font-medium whitespace-nowrap text-white first:pl-0 last:pr-0"
    >
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td
      style={style}
      className="border-b border-gray-700 px-2 py-1.5 align-top font-data tabular-nums first:pl-0 last:pr-0"
    >
      {children}
    </td>
  ),
  input: ({ checked, type }) =>
    type === "checkbox" ? (
      <input type="checkbox" checked={!!checked} disabled className="mr-1.5 align-[-2px] accent-orange-500" />
    ) : null,
};

const remarkPlugins = [remarkGfm];

/**
 * Coach-reply Markdown. Memoised on the source string: a finished reply never
 * re-parses while a later one streams.
 */
export const Markdown = memo(function Markdown({ source }: { source: string }) {
  return (
    <div className="min-w-0 break-words [&>*+*]:mt-3 [&>*+:is(h3,h4,h5,h6)]:mt-4 [&>:is(h3,h4,h5,h6)+*]:mt-1">
      <ReactMarkdown remarkPlugins={remarkPlugins} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
});
