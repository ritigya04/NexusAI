"use client";

import { ArrowRight, Menu as MenuIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Drawer } from "@/components/ui/drawer";
import { cn } from "@/lib/utils";

function subscribeScroll(onChange: () => void) {
  window.addEventListener("scroll", onChange, { passive: true });
  return () => window.removeEventListener("scroll", onChange);
}

/** Full-width site header: transparent over the hero, frosted glass with a hairline once the page scrolls. */
export function SiteHeader() {
  const scrolled = useSyncExternalStore(subscribeScroll, () => window.scrollY > 8, () => false);
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();

  return (
    <header
      className={cn(
        "fixed inset-x-0 top-0 z-40 border-b transition-[background-color,border-color,backdrop-filter] duration-300",
        scrolled ? "border-line bg-[color-mix(in_srgb,var(--bg)_72%,transparent)] backdrop-blur-xl" : "border-transparent bg-transparent",
      )}
    >
      <div className="flex h-16 w-full items-center gap-6 px-5 sm:px-8 lg:px-12">
        <Link href="/" className="flex items-center gap-2.5">
          <Logo className="h-7 w-7" />
          <span className="text-[17px] font-semibold tracking-[-0.02em]">NexusAI</span>
        </Link>
        <nav className="hidden items-center sm:flex" aria-label="Site">
          <Link href="/features" aria-current={pathname === "/features" ? "page" : undefined}
            className={cn("inline-flex h-9 items-center gap-2 rounded-full border border-line bg-surface-2/40 px-3.5 text-sm transition-colors hover:border-line-strong hover:text-fg", pathname === "/features" ? "text-fg" : "text-fg-muted")}>
            <span className="h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--accent)]" aria-hidden />
            Features
          </Link>
        </nav>
        <div className="ml-auto hidden items-center gap-3 sm:flex">
          <Link href="/login" className="inline-flex h-9 items-center px-2 text-sm text-fg-muted transition-colors hover:text-fg">Log in</Link>
          <ThemeToggle className="border-0 bg-transparent shadow-none" />
        </div>
        <div className="ml-auto flex items-center gap-2 sm:hidden">
          <ThemeToggle />
          <button type="button" onClick={() => setMenuOpen(true)} aria-label="Open menu"
            className="grid h-11 w-11 place-items-center rounded-md border border-line bg-surface-glass text-fg-muted shadow-edge hover:text-fg">
            <MenuIcon className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>
      <Drawer open={menuOpen} onOpenChange={setMenuOpen} title="Menu" side="right">
        <nav className="flex flex-col gap-1 p-3" aria-label="Site">
          <Link href="/features" onClick={() => setMenuOpen(false)} className="flex min-h-12 items-center rounded-lg px-3 text-[15px] hover:bg-surface-2/70">Features</Link>
          <Link href="/login" onClick={() => setMenuOpen(false)} className="flex min-h-12 items-center rounded-lg px-3 text-[15px] hover:bg-surface-2/70">Log in</Link>
          <Link href="/register" onClick={() => setMenuOpen(false)}
            className="mt-3 inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-accent text-[15px] font-medium text-accent-fg shadow-[0_8px_24px_-8px_var(--accent)]">
            Create workspace <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </nav>
      </Drawer>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="relative z-10 mt-8 border-t border-line">
      <div className="flex w-full flex-col gap-3 px-5 py-8 text-xs text-fg-subtle sm:flex-row sm:items-center sm:px-8 lg:px-12">
        <span className="flex items-center gap-2"><Logo className="h-4 w-4" /> NexusAI, an enterprise knowledge and incident intelligence copilot.</span>
        <span className="sm:ml-auto">FastAPI, Qdrant, LangGraph, MCP and Next.js.</span>
        <Link href="/privacy" className="underline-offset-4 hover:text-fg hover:underline">Privacy</Link>
      </div>
    </footer>
  );
}
