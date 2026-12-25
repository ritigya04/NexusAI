"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A side sheet for small screens (conversation history, sources). Slides in with a transform only. */
export function Drawer({
  open,
  onOpenChange,
  title,
  side = "left",
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  side?: "left" | "right";
  children: ReactNode;
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-slate-950/50 dark:bg-black/60" />
        <RadixDialog.Content
          className={cn(
            "glass-blur fixed inset-y-2 z-50 flex w-[min(22rem,calc(100vw-2.5rem))] flex-col rounded-2xl motion-safe:animate-[nexus-fade-up_160ms_ease-out]",
            side === "left" ? "left-2" : "right-2",
          )}
        >
          <div className="flex min-h-14 items-center justify-between gap-3 border-b border-line px-4">
            <RadixDialog.Title className="text-sm font-semibold">{title}</RadixDialog.Title>
            <RadixDialog.Description className="sr-only">{title}</RadixDialog.Description>
            <RadixDialog.Close className="grid h-11 w-11 place-items-center rounded-md text-fg-subtle hover:bg-surface-2 hover:text-fg" aria-label="Close">
              <X className="h-4 w-4" />
            </RadixDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
