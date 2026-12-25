import Link from "next/link";
import type { ReactNode } from "react";

import { Logo } from "@/components/logo";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_minmax(0,460px)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-line bg-surface p-10 lg:flex">
        <Link href="/" className="flex items-center gap-2">
          <Logo className="h-5 w-5" />
          <span className="font-semibold">NexusAI</span>
        </Link>
        <div className="max-w-md space-y-6">
          <p className="text-2xl leading-snug font-medium tracking-[-0.015em]">
            Every answer shows where it came from.
          </p>
          <ul className="space-y-3 text-[13px] text-fg-muted">
            <li className="flex gap-3">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-docs" />
              Documentation and runbooks you upload, cited by page and section.
            </li>
            <li className="flex gap-3">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-logs" />
              Facts extracted from your deployment and runtime logs.
            </li>
            <li className="flex gap-3">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-incident" />
              Past incidents and how they were resolved.
            </li>
            <li className="flex gap-3">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-code" />
              Commits, files and issues from connected GitHub repositories.
            </li>
          </ul>
        </div>
        <p className="text-xs text-fg-subtle">Your data stays in your organization. Every query is tenant-isolated.</p>
      </aside>
      <main className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
