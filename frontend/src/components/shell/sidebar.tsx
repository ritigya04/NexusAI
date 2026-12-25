"use client";

import {
  BarChart3,
  BookText,
  Building2,
  Check,
  ChevronsUpDown,
  Gauge,
  GitBranch,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Plus,
  Settings,
  Siren,
  UserRound,
  Workflow,
} from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { Logo } from "@/components/logo";
import { useSession } from "@/components/session";
import { ThemeToggle } from "@/components/theme-toggle";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

export const NAV = [
  {
    group: "Workspace",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutGrid },
      { href: "/assistant", label: "AI Assistant", icon: MessageSquare },
      { href: "/knowledge", label: "Knowledge Base", icon: BookText },
      { href: "/incidents", label: "Incident Intelligence", icon: Siren },
    ],
  },
  {
    group: "Automation",
    items: [
      { href: "/github", label: "GitHub Intelligence", icon: GitBranch },
      { href: "/agents", label: "Agent Center", icon: Workflow },
      { href: "/evaluation", label: "Evaluation & Monitoring", icon: Gauge },
    ],
  },
];

// Shown only to the platform owner (OWNER_EMAILS on the backend). The Insights API checks this itself.
const OWNER_NAV = { group: "Owner", items: [{ href: "/owner/insights", label: "Insights", icon: BarChart3 }] };

function OrgSwitcher() {
  const { session, switchOrganization } = useSession();
  const router = useRouter();
  return (
    <Menu
      align="start"
      trigger={
        <button className="flex min-h-12 w-full items-center gap-3 rounded-lg border border-line bg-surface-2/50 px-2.5 py-2 text-left shadow-edge transition-colors hover:border-line-strong">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-accent/30 bg-accent/10 text-[13px] font-semibold text-accent">
            {session.organization?.name.slice(0, 1).toUpperCase() ?? "?"}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{session.organization?.name ?? "No organization"}</span>
            <span className="block text-[11px] text-fg-subtle capitalize">{session.role}</span>
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 text-fg-subtle" aria-hidden />
        </button>
      }
    >
      <MenuLabel>Organizations</MenuLabel>
      {session.memberships.map((m) => (
        <MenuItem key={m.organization.id} onSelect={() => void switchOrganization(m.organization.id)}>
          <Building2 className="h-3.5 w-3.5 text-fg-subtle" />
          <span className="flex-1 truncate">{m.organization.name}</span>
          {m.organization.id === session.organization?.id && <Check className="h-3.5 w-3.5 text-accent" />}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={() => router.push("/settings/organization?create=1")}>
        <Plus className="h-3.5 w-3.5" /> New organization
      </MenuItem>
    </Menu>
  );
}

function UserMenu() {
  const { session, logout } = useSession();
  const router = useRouter();
  return (
    <Menu
      align="start"
      trigger={
        <button className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-surface-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-xs font-medium text-fg">
            {session.user.full_name.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{session.user.full_name}</span>
        </button>
      }
    >
      <MenuLabel>{session.user.email}</MenuLabel>
      <MenuItem onSelect={() => router.push("/settings/profile")}>
        <UserRound className="h-3.5 w-3.5" /> Profile
      </MenuItem>
      <MenuSeparator />
      <MenuItem onSelect={() => void logout()}>
        <LogOut className="h-3.5 w-3.5" /> Log out
      </MenuItem>
    </Menu>
  );
}

function ActivePill() {
  return (
    <motion.span
      layoutId="nav-active"
      className="absolute inset-0 rounded-lg border border-accent/40 bg-accent/10 shadow-[0_0_18px_-6px_var(--accent)]"
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
    />
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { session } = useSession();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const linkClass = (active: boolean) =>
    cn(
      "relative flex min-h-11 items-center gap-3 rounded-lg px-3 text-[13px] transition-colors sm:min-h-10",
      active ? "font-medium text-fg" : "text-fg-muted hover:bg-surface-2/70 hover:text-fg",
    );

  return (
    <div className="flex h-full flex-col gap-5 px-3 py-4">
      <Link href="/dashboard" onClick={onNavigate} className="flex items-center gap-2.5 px-2">
        <Logo className="h-6 w-6" />
        <span className="text-base font-semibold tracking-[-0.02em]">NexusAI</span>
      </Link>
      <OrgSwitcher />
      <nav className="no-scrollbar flex-1 space-y-6 overflow-y-auto" aria-label="Main">
        {(session.is_owner ? [...NAV, OWNER_NAV] : NAV).map((section) => (
          <div key={section.group} className="space-y-1">
            <p className="px-3 pb-1 text-xs font-medium text-fg-subtle">{section.group}</p>
            {section.items.map(({ href, label, icon: Icon }) => {
              const active = isActive(href);
              return (
                <Link key={href} href={href} onClick={onNavigate} className={linkClass(active)} aria-current={active ? "page" : undefined}>
                  {active && <ActivePill />}
                  <Icon className={cn("relative h-4 w-4 shrink-0", active && "text-accent")} aria-hidden />
                  <span className="relative flex-1 truncate">{label}</span>
                  {active && <span aria-hidden className="relative h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--accent)]" />}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="space-y-1 border-t border-line pt-3">
        <Link href="/settings" onClick={onNavigate} className={linkClass(isActive("/settings"))}
          aria-current={isActive("/settings") ? "page" : undefined}>
          {isActive("/settings") && <ActivePill />}
          <Settings className={cn("relative h-4 w-4", isActive("/settings") && "text-accent")} aria-hidden />
          <span className="relative">Settings</span>
        </Link>
        <div className="flex items-center gap-1">
          <UserMenu />
          <ThemeToggle />
        </div>
      </div>
    </div>
  );
}
