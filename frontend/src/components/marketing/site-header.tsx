import Link from "next/link";

import { Logo } from "@/components/logo";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-line/60 bg-bg/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-8">
        <Link href="/" className="flex items-center gap-2">
          <Logo className="h-5 w-5" />
          <span className="font-semibold tracking-[-0.01em]">NexusAI</span>
        </Link>
        <nav className="flex items-center gap-5 text-[13px] text-fg-muted" aria-label="Site">
          <Link href="/features" className="hover:text-fg">Features</Link>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link href="/login" className="rounded-md px-3 py-1.5 text-[13px] text-fg-muted hover:text-fg">Log in</Link>
          <Link href="/register" className="rounded-md bg-accent px-3 py-1.5 text-[13px] font-medium text-accent-fg hover:brightness-110">Create workspace</Link>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-xs text-fg-subtle sm:flex-row sm:px-8">
        <span>NexusAI, an enterprise knowledge and incident intelligence copilot.</span>
        <span className="sm:ml-auto">FastAPI, Qdrant, LangGraph, MCP and Next.js.</span>
      </div>
    </footer>
  );
}
