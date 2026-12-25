"use client";

import { MessageSquare, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/feedback";
import { Input } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import type { Conversation, Page } from "@/lib/types";
import { cn, timeAgo } from "@/lib/utils";

export function ConversationList({
  conversations,
  loading,
  activeId,
  onNew,
  onChanged,
  onDeleted,
}: {
  conversations: Page<Conversation> | undefined;
  loading: boolean;
  activeId: string | null;
  onNew: () => void;
  onChanged: () => void;
  onDeleted: (id: string) => void;
}) {
  const { notify } = useToast();
  const [renaming, setRenaming] = useState<Conversation | null>(null);
  const [title, setTitle] = useState("");
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const [busy, setBusy] = useState(false);

  async function rename() {
    if (!renaming || !title.trim()) return;
    setBusy(true);
    try {
      await api.patch(`/conversations/${renaming.id}`, { title: title.trim() });
      setRenaming(null);
      onChanged();
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.delete(`/conversations/${deleting.id}`);
      onDeleted(deleting.id);
      setDeleting(null);
      notify("Conversation deleted");
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="p-3">
        <Button onClick={onNew} className="w-full justify-center">
          <Plus className="h-3.5 w-3.5" /> New conversation
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {loading && !conversations ? (
          <div className="space-y-2 px-1">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div>
        ) : !conversations?.items.length ? (
          <p className="px-2 py-4 text-xs text-fg-subtle">Your conversations appear here.</p>
        ) : (
          <ul className="space-y-0.5">
            {conversations.items.map((c) => (
              <li key={c.id} className="group relative">
                <Link
                  href={`/assistant/${c.id}`}
                  className={cn(
                    "flex min-h-11 items-center gap-2.5 rounded-lg border py-1.5 pr-9 pl-2.5 text-[13px] transition-colors",
                    c.id === activeId
                      ? "border-accent/35 bg-accent/10 text-fg"
                      : "border-transparent text-fg-muted hover:bg-surface-2/70 hover:text-fg",
                  )}
                >
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{c.title}</span>
                    <span className="block text-[11px] text-fg-subtle">{timeAgo(c.updated_at)}</span>
                  </span>
                </Link>
                <div className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                  <Menu trigger={<button className="grid h-9 w-9 place-items-center rounded-md text-fg-subtle hover:bg-surface hover:text-fg sm:h-7 sm:w-7" aria-label={`Actions for ${c.title}`}><MoreHorizontal className="h-3.5 w-3.5" /></button>}>
                    <MenuItem onSelect={() => { setRenaming(c); setTitle(c.title); }}><Pencil className="h-3.5 w-3.5" /> Rename</MenuItem>
                    <MenuItem danger onSelect={() => setDeleting(c)}><Trash2 className="h-3.5 w-3.5" /> Delete</MenuItem>
                  </Menu>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Dialog
        open={Boolean(renaming)}
        onOpenChange={(o) => !o && setRenaming(null)}
        title="Rename conversation"
        footer={<><Button onClick={() => setRenaming(null)}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void rename()}>Save</Button></>}
      >
        <form onSubmit={(e) => { e.preventDefault(); void rename(); }}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} aria-label="Conversation title" autoFocus />
        </form>
      </Dialog>
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete conversation"
        description={`"${deleting?.title}" and its messages will be deleted.`}
        confirmLabel="Delete conversation"
        onConfirm={() => void remove()}
        loading={busy}
      />
    </div>
  );
}
