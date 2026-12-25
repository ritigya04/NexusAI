"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { Menu as MenuIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { Logo } from "@/components/logo";
import { SessionProvider } from "@/components/session";
import { Sidebar } from "@/components/shell/sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { api } from "@/lib/api";
import type { Session } from "@/lib/types";

export default function AppLayout({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    api.get<Session>("/auth/session").then(setSession).catch(setError);
  }, []);

  if (error) {
    return (
      <div className="mx-auto max-w-md p-8">
        <ErrorState error={error} onRetry={() => window.location.reload()} />
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex h-dvh">
        <div className="hidden w-64 p-3 lg:block">
          <Skeleton className="mb-6 h-6 w-28" />
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="mb-2 h-6 w-full" />
          ))}
        </div>
        <div className="flex-1 p-8">
          <Skeleton className="mb-3 h-7 w-56" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
      </div>
    );
  }

  return (
    <SessionProvider initial={session}>
      <div className="flex h-dvh overflow-hidden">
        <aside className="hidden w-64 shrink-0 p-3 pr-0 lg:block">
          <div className="glass-blur h-full rounded-2xl">
            <Sidebar />
          </div>
        </aside>
        <RadixDialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
          <RadixDialog.Portal>
            <RadixDialog.Overlay className="fixed inset-0 z-40 bg-slate-950/50 motion-safe:animate-[nexus-fade-up_150ms_ease-out] lg:hidden dark:bg-black/60" />
            <RadixDialog.Content className="glass-blur fixed inset-y-2 left-2 z-50 w-[min(18rem,calc(100vw-3rem))] rounded-2xl lg:hidden">
              <RadixDialog.Title className="sr-only">Navigation</RadixDialog.Title>
              <RadixDialog.Description className="sr-only">Main navigation</RadixDialog.Description>
              <Sidebar onNavigate={() => setMobileOpen(false)} />
            </RadixDialog.Content>
          </RadixDialog.Portal>
        </RadixDialog.Root>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="glass-blur sticky top-0 z-30 flex h-14 items-center gap-2 rounded-none border-x-0 border-t-0 px-2 lg:hidden">
            <button onClick={() => setMobileOpen(true)} className="grid h-11 w-11 place-items-center rounded-md hover:bg-surface-2" aria-label="Open navigation">
              <MenuIcon className="h-5 w-5" />
            </button>
            <Logo className="h-5 w-5" />
            <span className="flex-1 text-sm font-semibold">NexusAI</span>
            <ThemeToggle className="border-0 bg-transparent shadow-none" />
          </div>
          <main id="main" className="flex-1 overflow-y-auto">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={pathname.split("/").slice(0, 2).join("/")}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="h-full"
              >
                {children}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>
      </div>
    </SessionProvider>
  );
}
