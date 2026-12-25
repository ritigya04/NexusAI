"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders a Markdown answer and turns citation markers like [S2] into clickable chips.
 * The model's output is treated as untrusted: react-markdown does not render raw HTML.
 */
export function Answer({ content, validIds, onCite }: { content: string; validIds: Set<string>; onCite: (id: string) => void }) {
  const linked = content.replace(/\[(S\d+)\]/g, (match, id: string) => (validIds.has(id) ? `[${id}](#cite-${id})` : match));
  return (
    <div className="prose-answer text-[14px] leading-relaxed text-fg">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            if (href?.startsWith("#cite-")) {
              const id = href.slice(6);
              return (
                <button
                  type="button"
                  onClick={() => onCite(id)}
                  className="mx-0.5 inline-flex h-[18px] -translate-y-px items-center rounded-sm border border-docs/40 bg-docs/5 px-1 align-middle font-mono text-[11px] text-docs no-underline hover:brightness-125"
                  aria-label={`Show source ${id}`}
                >
                  {id}
                </button>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                {children}
              </a>
            );
          },
        }}
      >
        {linked}
      </ReactMarkdown>
    </div>
  );
}
