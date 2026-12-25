"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { Menu as MenuIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { Logo } from "@/components/logo";
import { SessionProvider } from "@/components/session";
import { Sidebar } from "@/components/shell/sidebar";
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
        <div className="hidden w-60 border-r border-line p-4 lg:block">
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
        <aside className="hidden w-60 shrink-0 border-r border-line bg-bg lg:block">
          <Sidebar />
        </aside>
        <RadixDialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
          <RadixDialog.Portal>
            <RadixDialog.Overlay className="fixed inset-0 z-40 bg-black/50 lg:hidden" />
            <RadixDialog.Content className="fixed inset-y-0 left-0 z-50 w-64 border-r border-line bg-bg lg:hidden">
              <RadixDialog.Title className="sr-only">Navigation</RadixDialog.Title>
              <Sidebar onNavigate={() => setMobileOpen(false)} />
            </RadixDialog.Content>
          </RadixDialog.Portal>
        </RadixDialog.Root>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-12 items-center gap-3 border-b border-line px-4 lg:hidden">
            <button onClick={() => setMobileOpen(true)} className="rounded p-1.5 hover:bg-surface-2" aria-label="Open navigation">
              <MenuIcon className="h-4 w-4" />
            </button>
            <Logo className="h-4 w-4" />
            <span className="text-[13px] font-semibold">NexusAI</span>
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
