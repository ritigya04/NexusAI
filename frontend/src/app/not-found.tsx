import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-start justify-center gap-3 px-8 sm:items-center">
      <p className="font-mono text-sm text-fg-subtle">404</p>
      <h1 className="text-xl font-semibold">This page does not exist</h1>
      <p className="text-[13px] text-fg-muted">Check the address, or go back to your dashboard.</p>
      <Link href="/dashboard" className="mt-2 rounded-md border border-line px-3 py-1.5 text-[13px] hover:bg-surface-2">Go to dashboard</Link>
    </div>
  );
}
