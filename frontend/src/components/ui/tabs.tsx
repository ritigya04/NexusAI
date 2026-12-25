"use client";

import * as RadixTabs from "@radix-ui/react-tabs";
import { motion } from "motion/react";
import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export function Tabs({
  value,
  onValueChange,
  tabs,
  children,
}: {
  value: string;
  onValueChange: (v: string) => void;
  tabs: { value: string; label: ReactNode }[];
  children: ReactNode;
}) {
  const id = useId();
  return (
    <RadixTabs.Root value={value} onValueChange={onValueChange}>
      <RadixTabs.List className="no-scrollbar flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line">
        {tabs.map((t) => (
          <RadixTabs.Trigger
            key={t.value}
            value={t.value}
            className={cn(
              "relative min-h-11 rounded-sm px-3.5 py-2.5 text-sm whitespace-nowrap text-fg-muted transition-colors hover:text-fg focus-visible:outline-offset-[-2px] sm:min-h-0",
              value === t.value && "text-accent",
            )}
          >
            {t.label}
            {value === t.value && (
              <motion.span
                layoutId={`tab-${id}`}
                className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent shadow-[0_0_12px_var(--accent)]"
                transition={{ duration: 0.18 }}
              />
            )}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {children}
    </RadixTabs.Root>
  );
}

export const TabPanel = ({ value, children, className }: { value: string; children: ReactNode; className?: string }) => (
  <RadixTabs.Content value={value} className={cn("pt-5 focus-visible:outline-none", className)}>
    {children}
  </RadixTabs.Content>
);
