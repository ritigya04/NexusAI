import Link from "next/link";
import type { ReactNode } from "react";

import { GalaxyBackdrop } from "@/components/auth/galaxy-backdrop";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden">
      <GalaxyBackdrop />
      <header className="relative z-10 border-b border-line/70">
        <div className="flex h-16 w-full items-center gap-6 px-5 sm:px-8 lg:px-12">
          <Link href="/" className="flex items-center gap-2">
            <Logo className="h-7 w-7" />
            <span className="text-[17px] font-semibold tracking-[-0.02em]">NexusAI</span>
          </Link>
          <Link href="/features" className="hidden text-[13px] text-fg-muted hover:text-fg sm:block">Features</Link>
          <div className="ml-auto"><ThemeToggle className="border-0 bg-transparent shadow-none" /></div>
        </div>
      </header>
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-10 sm:py-14">
        {/* Gradient hairline border around a frosted card. */}
        {/* More translucent than other glass so the galaxy reads through the card. */}
        <div className="gradient-ring w-full max-w-[420px] rounded-[22px] bg-white/55 px-6 py-8 shadow-[var(--edge),0_30px_80px_-30px_rgb(0_0_0/0.55)] backdrop-blur-[12px] backdrop-saturate-150 sm:px-9 sm:py-10 dark:bg-[#11131c]/50">
          {children}
        </div>
      </main>
    </div>
  );
}
