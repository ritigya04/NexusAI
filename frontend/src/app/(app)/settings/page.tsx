"use client";

import { Check, Copy, KeyRound } from "lucide-react";
import { useState } from "react";

import { useTheme } from "@/components/providers";
import { useSession } from "@/components/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Notice, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Panel } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { ApiToken } from "@/lib/types";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";

function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-md border border-line bg-surface-2 p-3 pr-10 font-mono text-xs">{text}</pre>
      <button
        onClick={() => { void navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
        className="absolute top-2 right-2 rounded p-1 text-fg-subtle hover:bg-surface hover:text-fg"
        aria-label="Copy"
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

function Tokens() {
  const { can } = useSession();
  const { notify } = useToast();
  const tokens = useApi<ApiToken[]>("/tokens");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("MCP client");
  const [scope, setScope] = useState("read");
  const [days, setDays] = useState("90");
  const [created, setCreated] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiToken | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      const t = await api.post<ApiToken & { token: string }>("/tokens", { name, scopes: scope === "write" ? ["read", "write"] : ["read"], expires_in_days: Number(days) });
      setCreated(t.token);
      setOpen(false);
      void tokens.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!revoking) return;
    try {
      await api.delete(`/tokens/${revoking.id}`);
      notify("Token revoked");
      setRevoking(null);
      void tokens.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  return (
    <Panel title="API tokens" actions={<Button size="sm" onClick={() => setOpen(true)}>Create token</Button>}>
      <p className="border-b border-line px-4 py-2.5 text-xs text-fg-muted">
        A token acts as you within the current organization. The MCP server uses it to call NexusAI. Write tokens can create GitHub issues.
      </p>
      {created && (
        <div className="space-y-2 border-b border-line px-4 py-3">
          <Notice tone="warning">Copy this token now. It is not shown again.</Notice>
          <CopyBlock text={created} />
          <Button size="sm" variant="ghost" onClick={() => setCreated(null)}>Done</Button>
        </div>
      )}
      {tokens.error && <div className="p-4"><ErrorState error={tokens.error} /></div>}
      {tokens.loading && !tokens.data ? (
        <div className="p-4"><Skeleton className="h-6" /></div>
      ) : !tokens.data?.length ? (
        <EmptyState icon={KeyRound} title="No tokens">Create one to connect Claude Desktop, an IDE or a script to NexusAI.</EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {tokens.data.map((t) => {
            const expired = t.expires_at && new Date(t.expires_at) < new Date();
            return (
              <li key={t.id} className={cn("flex flex-wrap items-center gap-3 px-4 py-2.5", (t.revoked_at || expired) && "opacity-50")}>
                <span className="text-[13px] font-medium">{t.name}</span>
                <span className="font-mono text-xs text-fg-subtle">{t.token_prefix}…</span>
                {t.scopes.map((s) => <Badge key={s} tone={s === "write" ? "warning" : "neutral"}>{s}</Badge>)}
                <span className="ml-auto text-xs text-fg-subtle">
                  {t.revoked_at ? "revoked" : expired ? "expired" : `used ${timeAgo(t.last_used_at)}, expires ${formatDateTime(t.expires_at)}`}
                </span>
                {!t.revoked_at && <Button size="sm" variant="ghost" onClick={() => setRevoking(t)}>Revoke</Button>}
              </li>
            );
          })}
        </ul>
      )}
      <Dialog open={open} onOpenChange={setOpen} title="Create API token" footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void create()}>Create token</Button></>}>
        <div className="space-y-3">
          <Field label="Name" htmlFor="tok-name"><Input id="tok-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Access" htmlFor="tok-scope">
              <Select id="tok-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="read">Read only</option>
                {can("member") && <option value="write">Read and write</option>}
              </Select>
            </Field>
            <Field label="Expires after" htmlFor="tok-days">
              <Select id="tok-days" value={days} onChange={(e) => setDays(e.target.value)}>
                <option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option>
              </Select>
            </Field>
          </div>
        </div>
      </Dialog>
      <ConfirmDialog open={Boolean(revoking)} onOpenChange={(o) => !o && setRevoking(null)} title="Revoke token" description={`Clients using "${revoking?.name}" lose access immediately.`} confirmLabel="Revoke token" onConfirm={() => void revoke()} />
    </Panel>
  );
}

const CLAUDE_DESKTOP_CONFIG = `{
  "mcpServers": {
    "nexusai": {
      "command": "uv",
      "args": ["run", "--directory", "C:\\\\path\\\\to\\\\nexusai\\\\mcp-server", "python", "-m", "nexus_mcp", "--transport", "stdio"],
      "env": { "NEXUS_API_URL": "http://localhost:8000", "NEXUS_API_TOKEN": "nxs_..." }
    }
  }
}`;

export default function GeneralSettingsPage() {
  const { theme, setTheme } = useTheme();
  return (
    <>
      <Panel title="Appearance" bodyClassName="flex gap-2 p-4">
        {(["dark", "light"] as const).map((t) => (
          <button key={t} onClick={() => setTheme(t)} aria-pressed={theme === t}
            className={cn("rounded-md border px-3 py-1.5 text-[13px] capitalize", theme === t ? "border-accent text-fg" : "border-line text-fg-muted hover:text-fg")}>
            {t}
          </button>
        ))}
      </Panel>
      <Tokens />
      <Panel title="Connect an MCP client" bodyClassName="space-y-3 p-4 text-[13px]">
        <p className="text-fg-muted">
          The NexusAI MCP server exposes knowledge search, incidents, logs and GitHub tools to any MCP client. For Claude Desktop, add this to its
          configuration file and replace the path and token:
        </p>
        <CopyBlock text={CLAUDE_DESKTOP_CONFIG} />
        <p className="text-fg-muted">
          For network clients, run <code className="font-mono text-xs">python -m nexus_mcp --transport streamable-http</code> and connect to
          <code className="ml-1 font-mono text-xs">http://127.0.0.1:8765/mcp</code>. See docs/MCP_GUIDE.md.
        </p>
      </Panel>
    </>
  );
}
