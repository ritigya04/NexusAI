import { Compass } from "lucide-react";
import Link from "next/link";

import { Logo } from "@/components/logo";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <div className="glass edge-glow w-full max-w-md space-y-4 rounded-2xl px-7 py-9 text-center">
        <Logo className="mx-auto h-8 w-8" />
        <p className="font-mono text-sm text-accent">404</p>
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">This page does not exist</h1>
        <p className="text-sm text-fg-muted">Check the address, or go back to your dashboard.</p>
        <Link href="/dashboard" className="inline-flex h-11 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg shadow-[0_6px_20px_-8px_var(--accent)] transition-shadow hover:shadow-glow">
          <Compass className="h-4 w-4" aria-hidden /> Go to dashboard
        </Link>
      </div>
    </div>
  );
}
