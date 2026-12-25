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
        "flex flex-col items-start gap-3 rounded-lg border border-dashed px-5 py-4 transition-colors sm:flex-row sm:items-center",
        dragging ? "border-accent bg-accent-soft" : "border-line-strong",
        disabled && "opacity-60",
      )}
    >
      <Upload className="h-4 w-4 text-fg-subtle" aria-hidden />
      <div className="flex-1 text-[13px]">
        <p className="text-fg">
          {busy.length ? `Uploading ${busy.join(", ")}…` : "Drop PDF, DOCX, Markdown or text files here"}
        </p>
        <p className="text-xs text-fg-subtle">
          {disabled ? "Viewers cannot upload documents." : `Up to ${MAX_MB} MB each. Files are parsed, chunked and embedded automatically.`}
        </p>
      </div>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => e.target.files && void uploadFiles(e.target.files)} />
      <button
        type="button"
        disabled={disabled || busy.length > 0}
        onClick={() => input.current?.click()}
        className="h-8 rounded-md bg-accent px-3 text-[13px] font-medium text-accent-fg hover:brightness-110 disabled:opacity-50"
      >
        Choose files
      </button>
    </div>
  );
}
