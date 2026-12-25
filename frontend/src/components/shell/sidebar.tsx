"use client";

import {
  BookText,
  Building2,
  Check,
  ChevronsUpDown,
  Gauge,
  GitBranch,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Moon,
  Plus,
  Settings,
  Siren,
  Sun,
  UserRound,
  Workflow,
} from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { Logo } from "@/components/logo";
import { useTheme } from "@/components/providers";
import { useSession } from "@/components/session";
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

function OrgSwitcher() {
  const { session, switchOrganization } = useSession();
  const router = useRouter();
  return (
    <Menu
      align="start"
      trigger={
        <button className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-surface-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-accent-soft text-[11px] font-semibold text-accent">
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
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  return (
    <Menu
      align="start"
      trigger={
        <button className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-surface-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-medium text-fg-muted">
            {session.user.full_name.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px]">{session.user.full_name}</span>
        </button>
      }
    >
      <MenuLabel>{session.user.email}</MenuLabel>
      <MenuItem onSelect={() => router.push("/settings/profile")}>
        <UserRound className="h-3.5 w-3.5" /> Profile
      </MenuItem>
      <MenuItem onSelect={() => setTheme(theme === "dark" ? "light" : "dark")}>
        {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        {theme === "dark" ? "Light theme" : "Dark theme"}
      </MenuItem>
      <MenuSeparator />
      <MenuItem onSelect={() => void logout()}>
        <LogOut className="h-3.5 w-3.5" /> Log out
      </MenuItem>
    </Menu>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const linkClass = (active: boolean) =>
    cn(
      "relative flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors",
      active ? "text-fg" : "text-fg-muted hover:bg-surface-2 hover:text-fg",
    );

  return (
    <div className="flex h-full flex-col gap-4 px-3 py-3">
      <div className="flex items-center gap-2 px-2 pt-1">
        <Logo className="h-5 w-5" />
        <span className="text-[14px] font-semibold tracking-[-0.01em]">NexusAI</span>
      </div>
      <OrgSwitcher />
      <nav className="flex-1 space-y-5 overflow-y-auto" aria-label="Main">
        {NAV.map((section) => (
          <div key={section.group} className="space-y-0.5">
            <p className="px-2 pb-1 text-[11px] text-fg-subtle">{section.group}</p>
            {section.items.map(({ href, label, icon: Icon }) => {
              const active = isActive(href);
              return (
                <Link key={href} href={href} onClick={onNavigate} className={linkClass(active)} aria-current={active ? "page" : undefined}>
                  {active && (
                    <motion.span
                      layoutId="nav-active"
                      className="absolute inset-0 rounded-md bg-surface-2"
                      transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
                    />
                  )}
                  <Icon className={cn("relative h-4 w-4", active ? "text-accent" : "")} aria-hidden />
                  <span className="relative">{label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="space-y-0.5 border-t border-line pt-3">
        <Link href="/settings" onClick={onNavigate} className={linkClass(isActive("/settings"))}>
          {isActive("/settings") && <motion.span layoutId="nav-active" className="absolute inset-0 rounded-md bg-surface-2" />}
          <Settings className={cn("relative h-4 w-4", isActive("/settings") && "text-accent")} aria-hidden />
          <span className="relative">Settings</span>
        </Link>
        <UserMenu />
      </div>
    </div>
  );
}
