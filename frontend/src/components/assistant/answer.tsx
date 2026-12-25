"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders a Markdown answer and turns citation markers like [S2] into clickable chips.
 * The model's output is treated as untrusted: react-markdown does not render raw HTML.
 */
export function Answer({ content, validIds, onCite }: { content: string; validIds: Set<string>; onCite: (id: string) => void }) {
  const linked = content.replace(/\[(S\d+)\]/g, (match, id: string) => (validIds.has(id) ? `[${id}](#cite-${id})` : match));
  // The renderer map must keep its identity across renders. A new map makes React remount every citation
  // button, and a button replaced between pointerdown and click (for example because focusing the message
  // re-rendered it) never receives the click. The latest onCite is read through a ref instead.
  const onCiteRef = useRef(onCite);
  useEffect(() => {
    onCiteRef.current = onCite;
  });
  const components = useMemo<Components>(() => ({ a: (props) => <CiteLink {...props} onCite={(id) => onCiteRef.current(id)} /> }), []);
  return (
    <div className="prose-answer text-[14px] leading-relaxed text-fg">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {linked}
      </ReactMarkdown>
    </div>
  );
}

function CiteLink({ href, children, onCite }: { href?: string; children?: ReactNode; onCite: (id: string) => void }) {
  if (href?.startsWith("#cite-")) {
    const id = href.slice(6);
    return (
      <button
        type="button"
        onClick={() => onCite(id)}
        className="mx-0.5 inline-flex h-5 -translate-y-px items-center rounded-md border border-docs/40 bg-docs/10 px-1.5 align-middle font-mono text-[11px] text-docs no-underline shadow-[0_0_10px_-4px_var(--docs)] transition-colors hover:bg-docs/20"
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
}
