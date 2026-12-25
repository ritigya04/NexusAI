"use client";

import { Upload } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import type { DocumentItem } from "@/lib/types";
import { cn } from "@/lib/utils";

const ACCEPT = ".pdf,.docx,.md,.markdown,.txt";
const MAX_MB = 20;

export function UploadZone({ onUploaded, disabled }: { onUploaded: (doc: DocumentItem) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<string[]>([]);
  const { notify } = useToast();

  async function uploadFiles(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      if (file.size > MAX_MB * 1024 * 1024) {
        notify(`${file.name} is larger than ${MAX_MB} MB`, "error");
        continue;
      }
      setBusy((b) => [...b, file.name]);
      const form = new FormData();
      form.append("file", file);
      try {
        const doc = await api.upload<DocumentItem>("/documents", form);
        onUploaded(doc);
        notify(`Uploaded ${file.name}. Processing has started.`);
      } catch (e) {
        notify(`${file.name}: ${errorMessage(e)}`, "error");
      } finally {
        setBusy((b) => b.filter((n) => n !== file.name));
      }
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!disabled && e.dataTransfer.files.length) void uploadFiles(e.dataTransfer.files);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={cn(
        "flex flex-col items-start gap-4 rounded-xl border-2 border-dashed px-5 py-5 transition-[border-color,background-color,box-shadow] sm:flex-row sm:items-center sm:px-6",
        dragging
          ? "border-accent bg-accent/10 shadow-[0_0_32px_-12px_var(--accent)]"
          : "border-accent/30 bg-accent/[0.04] hover:border-accent/50",
        disabled && "opacity-60",
      )}
    >
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-accent/30 bg-accent/10 text-accent shadow-[0_0_24px_-8px_var(--accent)]">
        <Upload className="h-5 w-5" aria-hidden />
      </span>
      <div className="flex-1 space-y-0.5">
        <p className="text-sm font-medium text-fg">
          {busy.length ? `Uploading ${busy.join(", ")}…` : "Drop PDF, DOCX, Markdown or text files here"}
        </p>
        <p className="text-[13px] text-fg-muted">
          {disabled ? "Viewers cannot upload documents." : `Up to ${MAX_MB} MB each. Files are parsed, chunked and embedded automatically.`}
        </p>
      </div>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => e.target.files && void uploadFiles(e.target.files)} />
      <div className="flex flex-col items-start gap-2 sm:items-end">
        <button
          type="button"
          disabled={disabled || busy.length > 0}
          onClick={() => input.current?.click()}
          className="inline-flex h-11 items-center gap-2 rounded-md bg-accent px-4 text-[13px] font-medium text-accent-fg shadow-[0_6px_20px_-8px_var(--accent)] transition-shadow hover:shadow-glow disabled:opacity-50 sm:h-9"
        >
          <Upload className="h-4 w-4" aria-hidden /> Choose files
        </button>
        <span className="text-[11px] text-fg-subtle">PDF, DOCX, MD, TXT</span>
      </div>
    </div>
  );
}
