"use client";

import { Eye, EyeOff, GitBranch, Lock, Plus, Unplug } from "lucide-react";
import Link from "next/link";
import { useState, type CSSProperties } from "react";

import { useSession } from "@/components/session";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Notice, Skeleton, SkeletonRows } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { PageContainer, PageHeader, Panel } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { GithubStatus, RepoSummary, Repository } from "@/lib/types";
import { timeAgo } from "@/lib/utils";

function ConnectForm({ onConnected }: { onConnected: (s: GithubStatus) => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      onConnected(await api.put<GithubStatus>("/github/connection", { token }));
      setToken("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void connect(); }} className="space-y-4">
      <ol className="list-decimal space-y-1 pl-5 text-[13px] text-fg-muted">
        <li>
          On GitHub, open Settings, Developer settings, Fine-grained tokens, and choose{" "}
          <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer" className="text-accent hover:underline">Generate new token</a>.
        </li>
        <li>Under Repository access, select only the repositories NexusAI should read.</li>
        <li>Grant read-only Contents, Metadata and Issues. Add Issues: write only if the agent may create issues.</li>
        <li>Paste the token below. It is verified with GitHub, then stored encrypted.</li>
      </ol>
      <Field label="Fine-grained personal access token" htmlFor="gh-token" error={error ?? undefined}>
        {/* A text field masked with CSS rather than type="password": browsers then do not offer the saved
            login password here, or ask to "update" it after submitting a GitHub token. */}
        <div className="relative">
          <Input
            id="gh-token"
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            data-form-type="other"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="github_pat_…"
            className="pr-11 font-mono"
            style={showToken ? undefined : ({ WebkitTextSecurity: "disc" } as CSSProperties)}
          />
          <button type="button" onClick={() => setShowToken((v) => !v)} aria-label={showToken ? "Hide token" : "Show token"}
            className="absolute top-1/2 right-1 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-md text-fg-subtle hover:text-fg sm:h-7 sm:w-7">
            {showToken ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
          </button>
        </div>
      </Field>
      <Button type="submit" variant="primary" loading={busy} disabled={token.length < 20}>Connect GitHub</Button>
    </form>
  );
}

function AddRepositoryDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (o: boolean) => void; onAdded: () => void }) {
  const available = useApi<RepoSummary[]>(open ? "/github/available-repositories" : null);
  const { notify } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  async function add(fullName: string) {
    setBusy(fullName);
    try {
      await api.post("/github/repositories", { full_name: fullName });
      notify(`Connected ${fullName}`);
      onAdded();
      void available.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }

  const items = (available.data ?? []).filter((r) => r.full_name.toLowerCase().includes(filter.toLowerCase()));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add a repository" description="Repositories your token can access.">
      <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter repositories" aria-label="Filter repositories" className="mb-3" />
      {available.error && <ErrorState error={available.error} onRetry={available.reload} />}
      {available.loading ? (
        <div className="space-y-2"><Skeleton className="h-9" /><Skeleton className="h-9" /></div>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {items.map((r) => (
            <li key={r.full_name} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 truncate text-[13px] font-medium">{r.private && <Lock className="h-3 w-3 text-fg-subtle" />}{r.full_name}</p>
                <p className="truncate text-xs text-fg-subtle">{r.language ?? "—"}, updated {timeAgo(r.updated_at)}</p>
              </div>
              {r.tracked ? <Badge tone="success">connected</Badge> : <Button size="sm" loading={busy === r.full_name} onClick={() => void add(r.full_name)}>Add</Button>}
            </li>
          ))}
          {!items.length && <li className="px-3 py-4 text-[13px] text-fg-muted">No repositories found.</li>}
        </ul>
      )}
    </Dialog>
  );
}

export default function GithubPage() {
  const { can } = useSession();
  const { notify } = useToast();
  const status = useApi<GithubStatus>("/github/status");
  const repos = useApi<Repository[]>(status.data?.connected ? "/github/repositories" : null);
  const [adding, setAdding] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const s = status.data;

  async function disconnect() {
    try {
      await api.delete("/github/connection");
      status.setData({ connected: false, github_login: null, token_hint: null, scopes: null, connected_at: null });
      setDisconnecting(false);
      notify("GitHub disconnected");
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  return (
    <PageContainer>
      <PageHeader
        title="GitHub Intelligence"
        description="Browse code, commits and issues of connected repositories, analyze them, and import their documentation into the knowledge base."
        actions={s?.connected && can("member") && <Button variant="primary" onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5" /> Add repository</Button>}
      />
      {status.error && <ErrorState error={status.error} onRetry={status.reload} />}
      {!s ? (
        <Skeleton className="h-40" />
      ) : !s.connected ? (
        <Panel title="Connect GitHub" bodyClassName="p-5">
          {can("admin") ? (
            <ConnectForm onConnected={(st) => { status.setData(st); notify(`Connected as ${st.github_login}`); }} />
          ) : (
            <Notice>GitHub is not connected for this organization. Ask an admin or owner to connect it.</Notice>
          )}
        </Panel>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3 glass rounded-xl px-4 py-3 text-[13px]">
            <GitBranch className="h-4 w-4 text-code" />
            <span>Connected as <span className="font-medium">{s.github_login}</span></span>
            <span className="font-mono text-xs text-fg-subtle">{s.token_hint}</span>
            {s.scopes && <span className="text-xs text-fg-subtle">scopes: {s.scopes}</span>}
            {can("admin") && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setDisconnecting(true)}><Unplug className="h-3.5 w-3.5" /> Disconnect</Button>}
          </div>
          <div className="overflow-hidden glass rounded-xl">
            {repos.loading && !repos.data ? (
              <SkeletonRows rows={3} />
            ) : !repos.data?.length ? (
              <EmptyState icon={GitBranch} title="No repositories connected" action={can("member") ? <Button onClick={() => setAdding(true)}>Add repository</Button> : undefined}>
                Connected repositories can be linked to incidents so the investigation agent reads their recent commits.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {repos.data.map((r) => (
                  <li key={r.id}>
                    <Link href={`/github/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                      <GitBranch className="h-4 w-4 text-code" />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate text-[13px] font-medium">{r.private && <Lock className="h-3 w-3 text-fg-subtle" />}{r.full_name}</p>
                        <p className="truncate text-xs text-fg-subtle">{r.analysis.summary || r.description || "Not analyzed yet"}</p>
                      </div>
                      {r.language && <Badge>{r.language}</Badge>}
                      {r.analyzed_at && <Badge tone="accent">analyzed</Badge>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-xs text-fg-subtle">
            GitHub limits: 5,000 API requests per hour per token. Code search covers the default branch only. Files over 1 MB are not displayed.
          </p>
        </div>
      )}
      <AddRepositoryDialog open={adding} onOpenChange={setAdding} onAdded={() => void repos.reload()} />
      <ConfirmDialog open={disconnecting} onOpenChange={setDisconnecting} title="Disconnect GitHub" description="The stored token is deleted. Connected repositories stay listed but cannot be read until you reconnect." confirmLabel="Disconnect" onConfirm={() => void disconnect()} />
    </PageContainer>
  );
}
