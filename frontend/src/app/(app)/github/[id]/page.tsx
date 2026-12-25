"use client";

import { ExternalLink, File, Folder, Search } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { useSession } from "@/components/session";
import { Badge } from "@/components/ui/badge";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Notice, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { PageContainer, PageHeader, Panel } from "@/components/ui/page";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Commit, DocumentItem, Issue, Repository, TreeEntry } from "@/lib/types";
import { formatBytes, timeAgo } from "@/lib/utils";

interface FileContent { path: string; content: string; binary: boolean; size: number; html_url?: string }
interface CommitDetail extends Commit { stats: Record<string, number>; files: { filename: string; status: string; additions: number; deletions: number; patch: string }[] }

function Overview({ repo, onChange }: { repo: Repository; onChange: (r: Repository) => void }) {
  const { can } = useSession();
  const { notify } = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState<"analyze" | "sync" | null>(null);
  const a = repo.analysis;

  async function analyze() {
    setBusy("analyze");
    try {
      onChange(await api.post<Repository>(`/github/repositories/${repo.id}/analyze`));
      notify("Analysis updated");
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }

  async function sync() {
    setBusy("sync");
    try {
      const docs = await api.post<DocumentItem[]>(`/github/repositories/${repo.id}/sync-docs`);
      notify(docs.length ? `Importing ${docs.length} document(s) into the knowledge base` : "No new Markdown documentation found");
      if (docs.length) router.push("/knowledge");
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      {can("member") && (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void analyze()} loading={busy === "analyze"}>{repo.analyzed_at ? "Re-analyze" : "Analyze repository"}</Button>
          <Button onClick={() => void sync()} loading={busy === "sync"}>Import README and docs/ into knowledge base</Button>
        </div>
      )}
      {!repo.analyzed_at ? (
        <Notice>Analysis reads the README, top-level files and language statistics, and summarizes the repository with the LLM.</Notice>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel title="Summary" bodyClassName="space-y-3 p-4 text-[13px]">
            <p>{a.summary}</p>
            {!!a.tech_stack?.length && <div className="flex flex-wrap gap-1">{a.tech_stack.map((t) => <Badge key={t}>{t}</Badge>)}</div>}
            <p className="text-xs text-fg-subtle">Analyzed {timeAgo(repo.analyzed_at)}</p>
          </Panel>
          {!!a.structure?.length && (
            <Panel title="Structure" bodyClassName="p-0">
              <ul className="divide-y divide-line text-[13px]">
                {a.structure.map((s) => <li key={s.path} className="px-4 py-2"><span className="font-mono text-xs text-code">{s.path}</span><p className="text-xs text-fg-muted">{s.purpose}</p></li>)}
              </ul>
            </Panel>
          )}
          {!!a.setup_hints?.length && (
            <Panel title="Setup" bodyClassName="p-4"><ol className="list-decimal space-y-1 pl-5 text-[13px]">{a.setup_hints.map((h, i) => <li key={i}>{h}</li>)}</ol></Panel>
          )}
          {!!a.risks?.length && (
            <Panel title="Observed gaps" bodyClassName="p-4"><ul className="list-disc space-y-1 pl-5 text-[13px] text-fg-muted">{a.risks.map((h, i) => <li key={i}>{h}</li>)}</ul></Panel>
          )}
        </div>
      )}
    </div>
  );
}

function Files({ repo }: { repo: Repository }) {
  const [path, setPath] = useState("");
  const [file, setFile] = useState<FileContent | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const tree = useApi<TreeEntry[]>(`/github/repositories/${repo.id}/tree`, { path });
  const crumbs = path ? path.split("/") : [];

  async function open(entry: TreeEntry) {
    if (entry.type === "dir") {
      setPath(entry.path);
      setFile(null);
      return;
    }
    setFileError(null);
    try {
      setFile(await api.get<FileContent>(`/github/repositories/${repo.id}/file`, { path: entry.path }));
    } catch (e) {
      setFileError(errorMessage(e));
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
      <div className="overflow-hidden rounded-lg border border-line bg-surface">
        <div className="flex flex-wrap items-center gap-1 border-b border-line px-3 py-2 text-xs">
          <button onClick={() => setPath("")} className="text-accent hover:underline">{repo.full_name.split("/")[1]}</button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">/<button onClick={() => setPath(crumbs.slice(0, i + 1).join("/"))} className="text-accent hover:underline">{c}</button></span>
          ))}
        </div>
        {tree.error && <div className="p-3"><ErrorState error={tree.error} /></div>}
        {tree.loading ? (
          <div className="space-y-2 p-3"><Skeleton className="h-5" /><Skeleton className="h-5" /></div>
        ) : (
          <ul className="max-h-[60vh] overflow-y-auto py-1">
            {tree.data?.map((e) => (
              <li key={e.path}>
                <button onClick={() => void open(e)} className={`flex w-full items-center gap-2 px-3 py-1 text-left text-[13px] hover:bg-surface-2 ${file?.path === e.path ? "bg-surface-2" : ""}`}>
                  {e.type === "dir" ? <Folder className="h-3.5 w-3.5 text-code" /> : <File className="h-3.5 w-3.5 text-fg-subtle" />}
                  <span className="truncate">{e.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface">
        {fileError ? (
          <div className="p-4"><ErrorState error={new Error(fileError)} /></div>
        ) : !file ? (
          <p className="p-6 text-[13px] text-fg-muted">Select a file to view it.</p>
        ) : (
          <>
            <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-xs">
              <span className="font-mono">{file.path}</span>
              <span className="text-fg-subtle">{formatBytes(file.size)}</span>
              {file.html_url && <a href={file.html_url} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-accent">GitHub <ExternalLink className="h-3 w-3" /></a>}
            </div>
            {file.binary ? (
              <p className="p-6 text-[13px] text-fg-muted">Binary file, not displayed.</p>
            ) : (
              <pre className="max-h-[60vh] overflow-auto p-3 font-mono text-xs leading-relaxed">
                {file.content.split("\n").map((line, i) => (
                  <div key={i} className="flex"><span className="w-10 shrink-0 pr-3 text-right text-fg-subtle select-none">{i + 1}</span><span className="whitespace-pre">{line}</span></div>
                ))}
              </pre>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Commits({ repo }: { repo: Repository }) {
  const commits = useApi<Commit[]>(`/github/repositories/${repo.id}/commits`);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const { notify } = useToast();

  async function show(sha: string) {
    try {
      setDetail(await api.get<CommitDetail>(`/github/repositories/${repo.id}/commits/${sha}`));
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  if (commits.error) return <ErrorState error={commits.error} onRetry={commits.reload} />;
  return (
    <>
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {commits.loading && <li className="p-4"><Skeleton className="h-5" /></li>}
        {commits.data?.map((c) => (
          <li key={c.sha}>
            <button onClick={() => void show(c.sha)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2">
              <span className="font-mono text-xs text-code">{c.sha.slice(0, 7)}</span>
              <span className="min-w-0 flex-1 truncate text-[13px]">{c.message.split("\n")[0]}</span>
              <span className="hidden text-xs text-fg-subtle sm:block">{c.author}</span>
              <span className="w-24 text-right text-xs text-fg-subtle">{timeAgo(c.date)}</span>
            </button>
          </li>
        ))}
      </ul>
      <Dialog open={Boolean(detail)} onOpenChange={(o) => !o && setDetail(null)} title={detail?.message.split("\n")[0] ?? ""} description={detail ? `${detail.sha.slice(0, 10)} by ${detail.author}` : undefined} className="max-w-3xl">
        {detail && (
          <div className="space-y-3">
            {detail.files.map((f) => (
              <details key={f.filename} className="rounded-md border border-line">
                <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-xs">
                  <span className="font-mono">{f.filename}</span>
                  <Badge>{f.status}</Badge>
                  <span className="ml-auto text-success">+{f.additions}</span><span className="text-danger">−{f.deletions}</span>
                </summary>
                <pre className="max-h-72 overflow-auto border-t border-line bg-surface-2 p-3 font-mono text-xs">
                  {f.patch.split("\n").map((l, i) => (
                    <div key={i} className={l.startsWith("+") ? "text-success" : l.startsWith("-") ? "text-danger" : "text-fg-muted"}>{l}</div>
                  ))}
                </pre>
              </details>
            ))}
          </div>
        )}
      </Dialog>
    </>
  );
}

function Issues({ repo }: { repo: Repository }) {
  const { can } = useSession();
  const { notify } = useToast();
  const [state, setState] = useState("open");
  const issues = useApi<Issue[]>(`/github/repositories/${repo.id}/issues`, { state });
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      const issue = await api.post<{ number: number; html_url: string }>(`/github/repositories/${repo.id}/issues`, { title, body, confirm: true });
      notify(`Created issue #${issue.number}`);
      setConfirming(false);
      setCreating(false);
      setTitle("");
      setBody("");
      void issues.reload();
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Select value={state} onChange={(e) => setState(e.target.value)} aria-label="Issue state" className="w-36">
          <option value="open">Open</option>
          <option value="closed">Closed</option>
          <option value="all">All</option>
        </Select>
        {can("member") && <Button onClick={() => setCreating(true)}>New issue</Button>}
      </div>
      {issues.error && <ErrorState error={issues.error} onRetry={issues.reload} />}
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {issues.loading && <li className="p-4"><Skeleton className="h-5" /></li>}
        {!issues.loading && !issues.data?.length && <li className="px-4 py-6 text-[13px] text-fg-muted">No {state === "all" ? "" : state} issues.</li>}
        {issues.data?.map((i) => (
          <li key={i.number} className="flex items-center gap-3 px-4 py-2.5">
            <span className="font-mono text-xs text-fg-subtle">#{i.number}</span>
            <a href={i.html_url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-[13px] hover:underline">{i.title}</a>
            {i.labels.slice(0, 3).map((l) => <Badge key={l}>{l}</Badge>)}
            <span className="w-24 text-right text-xs text-fg-subtle">{timeAgo(i.created_at)}</span>
          </li>
        ))}
      </ul>
      <Dialog open={creating} onOpenChange={setCreating} title="New GitHub issue" description={`Creates a public action in ${repo.full_name}.`}
        footer={<><Button onClick={() => setCreating(false)}>Cancel</Button><Button variant="primary" disabled={title.trim().length < 3} onClick={() => setConfirming(true)}>Review</Button></>}>
        <div className="space-y-3">
          <Field label="Title" htmlFor="issue-title"><Input id="issue-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={256} /></Field>
          <Field label="Description" htmlFor="issue-body"><Textarea id="issue-body" rows={6} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
        </div>
      </Dialog>
      <Dialog open={confirming} onOpenChange={setConfirming} title="Create this issue on GitHub?" description={`"${title}" will be visible to everyone with access to ${repo.full_name}.`}
        footer={<><Button onClick={() => setConfirming(false)}>Back</Button><Button variant="primary" loading={busy} onClick={() => void create()}>Create issue</Button></>} />
    </div>
  );
}

function CodeSearch({ repo }: { repo: Repository }) {
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ total_count: number; items: { name: string; path: string; html_url: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setResult(await api.get(`/github/repositories/${repo.id}/search`, { q }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <form onSubmit={run} className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Function name, config key, error string" aria-label="Code search" className="max-w-md" />
        <Button type="submit" variant="primary" loading={busy} disabled={q.trim().length < 2}><Search className="h-3.5 w-3.5" /> Search</Button>
      </form>
      {error && <ErrorState error={new Error(error)} />}
      {result && (
        result.items.length ? (
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            <li className="px-4 py-2 text-xs text-fg-subtle">{result.total_count} match(es) on the default branch</li>
            {result.items.map((i) => (
              <li key={i.path} className="px-4 py-2"><a href={i.html_url} target="_blank" rel="noreferrer" className="font-mono text-xs text-code hover:underline">{i.path}</a></li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={Search} title="No matches">GitHub code search only indexes the default branch, and newly pushed code may take a while to appear.</EmptyState>
        )
      )}
    </div>
  );
}

export default function RepositoryPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useSession();
  const { notify } = useToast();
  const [tab, setTab] = useState("overview");
  const [removing, setRemoving] = useState(false);
  const repo = useApi<Repository>(`/github/repositories/${id}`);
  const r = repo.data;

  async function untrack() {
    try {
      await api.delete(`/github/repositories/${id}`);
      notify("Repository disconnected");
      router.push("/github");
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  if (repo.error) return <PageContainer><BackLink href="/github" label="GitHub Intelligence" /><ErrorState error={repo.error} onRetry={repo.reload} /></PageContainer>;
  if (!r) return <PageContainer><Skeleton className="mb-4 h-8 w-72" /><Skeleton className="h-60" /></PageContainer>;

  return (
    <PageContainer wide>
      <PageHeader
        back={<BackLink href="/github" label="GitHub Intelligence" />}
        title={r.full_name}
        description={r.description ?? `Default branch ${r.default_branch}`}
        actions={
          <>
            {r.html_url && <a href={r.html_url} target="_blank" rel="noreferrer"><Button><ExternalLink className="h-3.5 w-3.5" /> Open on GitHub</Button></a>}
            {can("member") && <Button variant="ghost" onClick={() => setRemoving(true)}>Disconnect</Button>}
          </>
        }
      />
      <Tabs value={tab} onValueChange={setTab} tabs={[{ value: "overview", label: "Overview" }, { value: "files", label: "Files" }, { value: "commits", label: "Commits" }, { value: "issues", label: "Issues" }, { value: "search", label: "Code search" }]}>
        <TabPanel value="overview"><Overview repo={r} onChange={(x) => repo.setData(x)} /></TabPanel>
        <TabPanel value="files"><Files repo={r} /></TabPanel>
        <TabPanel value="commits"><Commits repo={r} /></TabPanel>
        <TabPanel value="issues"><Issues repo={r} /></TabPanel>
        <TabPanel value="search"><CodeSearch repo={r} /></TabPanel>
      </Tabs>
      <ConfirmDialog open={removing} onOpenChange={setRemoving} title="Disconnect repository" description="It is removed from NexusAI. Nothing changes on GitHub." confirmLabel="Disconnect" onConfirm={() => void untrack()} />
    </PageContainer>
  );
}
