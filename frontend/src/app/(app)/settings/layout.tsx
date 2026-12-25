"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { PageContainer, PageHeader } from "@/components/ui/page";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/settings", label: "General" },
  { href: "/settings/organization", label: "Organization" },
  { href: "/settings/profile", label: "Profile" },
];

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <PageContainer>
      <PageHeader title="Settings" description="Appearance, API tokens for MCP clients, organization members and your profile." />
      <div className="grid gap-8 md:grid-cols-[180px_1fr]">
        <nav aria-label="Settings" className="flex gap-1 overflow-x-auto md:flex-col">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={pathname === l.href ? "page" : undefined}
              className={cn("rounded-md px-3 py-1.5 text-[13px] whitespace-nowrap", pathname === l.href ? "bg-surface-2 text-fg" : "text-fg-muted hover:text-fg")}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="min-w-0 space-y-8">{children}</div>
      </div>
    </PageContainer>
  );
}
