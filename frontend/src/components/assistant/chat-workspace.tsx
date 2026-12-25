"use client";

import { ArrowUp, Check, Copy, History, LifeBuoy, PanelRight, RotateCcw, Square, ThumbsDown, ThumbsUp, Zap } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Answer } from "@/components/assistant/answer";
import { ConversationList } from "@/components/assistant/conversation-list";
import { Drawer } from "@/components/ui/drawer";
import { ErrorState, Notice, Skeleton } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage, parseError, readSse } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { ChatMessage, Conversation, ConversationDetail, Page, Source } from "@/lib/types";
import { cn, formatMs } from "@/lib/utils";

interface UiMessage {
  id: string;
  /** Stable React key: survives the pending id being replaced by the stored message id. */
  key?: string;
  role: "user" | "assistant";
  content: string;
  sources: Source[];
  citations: Source[];
  grounded: boolean;
  latencyMs: number | null;
  feedback: number | null;
  streaming?: boolean;
  error?: string;
  rewrittenQuery?: string;
}

const SUGGESTIONS = [
  { text: "How do we roll back a failed deployment?", tag: "Deployments", icon: RotateCcw },
  { text: "What does a connection pool exhausted error mean for checkout?", tag: "Database", icon: Zap },
  { text: "Which error codes are safe to retry?", tag: "Error handling", icon: LifeBuoy },
];

const WIDE = "(min-width: 1280px)";

function fromApi(m: ChatMessage, question?: string): UiMessage {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    sources: (m.retrieval?.sources as Source[] | undefined) ?? [],
    citations: m.citations ?? [],
    grounded: m.grounded,
    latencyMs: m.latency_ms,
    feedback: m.feedback,
    error: m.status === "error" ? "The response was interrupted." : undefined,
    rewrittenQuery: m.retrieval?.rewritten_query && m.retrieval.rewritten_query !== question ? m.retrieval.rewritten_query : undefined,
  };
}

function SourceList({ sources, cited, highlight, idPrefix = "" }: { sources: Source[]; cited: Set<string>; highlight: string | null; idPrefix?: string }) {
  return (
    <ol className="space-y-2.5">
      {sources.map((s) => (
        <li
          key={s.id}
          id={`${idPrefix}source-${s.id}`}
          className={cn(
            "rounded-xl border bg-surface-2/50 px-3.5 py-3 shadow-edge transition-[border-color,box-shadow,opacity]",
            highlight === s.id ? "border-docs/70 shadow-[0_0_0_1px_var(--docs),0_0_24px_-8px_var(--docs)]" : "border-line",
            !cited.has(s.id) && highlight !== s.id && "opacity-75",
          )}
        >
          <div className="flex items-start gap-2">
            <Link href={`/knowledge/${s.document_id}`} className="min-w-0 flex-1 text-[13px] leading-snug font-medium text-fg hover:text-accent">
              {s.title}
            </Link>
            <span className="inline-flex h-5 shrink-0 items-center rounded-md border border-docs/40 bg-docs/10 px-1.5 font-mono text-[11px] text-docs">{s.id}</span>
          </div>
          <p className="mt-1 text-[11px] text-fg-subtle">
            {[s.page && `page ${s.page}`, s.section].filter(Boolean).join(", ")}
            <span className={cn("ml-1.5", cited.has(s.id) ? "text-success" : "")}>{cited.has(s.id) ? "cited" : "retrieved, not cited"}</span>
          </p>
          <p className="mt-2 line-clamp-4 text-xs leading-relaxed text-fg-muted">{s.snippet}</p>
        </li>
      ))}
    </ol>
  );
}

function AssistantMessage({ m, onCite, onFeedback }: { m: UiMessage; onCite: (msgId: string, id: string) => void; onFeedback: (m: UiMessage, rating: 1 | -1) => void }) {
  const [copied, setCopied] = useState(false);
  const valid = new Set(m.sources.map((s) => s.id));
  return (
    <div className="space-y-2">
      {m.content ? (
        <Answer content={m.content} validIds={valid} onCite={(id) => onCite(m.id, id)} />
      ) : m.streaming ? (
        <div className="flex items-center gap-2 text-[13px] text-fg-muted" role="status">
          <span className="flex gap-1">
            {[0, 1, 2].map((i) => (
              <motion.span key={i} className="h-1.5 w-1.5 rounded-full bg-fg-subtle" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1, repeat: Infinity, delay: i * 0.15 }} />
            ))}
          </span>
          {m.sources.length ? `Reading ${m.sources.length} passages` : "Searching the knowledge base"}
        </div>
      ) : null}
      {m.error && <p className="text-xs text-danger">{m.error}</p>}
      {!m.streaming && m.content && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-fg-subtle">
          {!m.grounded && <span className="text-warning">No sources cited</span>}
          {m.latencyMs !== null && <span>{formatMs(m.latencyMs)}</span>}
          {m.rewrittenQuery && <span className="truncate" title="Follow-up rewritten for search">Searched: “{m.rewrittenQuery}”</span>}
          <span className="ml-auto flex items-center gap-1">
            <button
              onClick={() => {
                void navigator.clipboard.writeText(m.content);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="grid h-9 w-9 place-items-center rounded-md hover:bg-surface-2 hover:text-fg sm:h-7 sm:w-7"
              aria-label="Copy answer"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
            <button onClick={() => onFeedback(m, 1)} className={cn("grid h-9 w-9 place-items-center rounded-md hover:bg-surface-2 hover:text-fg sm:h-7 sm:w-7", m.feedback === 1 && "text-success")} aria-label="Helpful" aria-pressed={m.feedback === 1}>
              <ThumbsUp className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => onFeedback(m, -1)} className={cn("grid h-9 w-9 place-items-center rounded-md hover:bg-surface-2 hover:text-fg sm:h-7 sm:w-7", m.feedback === -1 && "text-danger")} aria-label="Not helpful" aria-pressed={m.feedback === -1}>
              <ThumbsDown className="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

export function ChatWorkspace({ initialId }: { initialId: string | null }) {
  const { notify } = useToast();
  const [conversationId, setConversationId] = useState<string | null>(initialId);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [loadingConv, setLoadingConv] = useState(Boolean(initialId));
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [focus, setFocus] = useState<{ msgId: string; sourceId: string | null } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const conversations = useApi<Page<Conversation>>("/conversations", { limit: 50 });

  useEffect(() => {
    if (!initialId) return;
    let cancelled = false;
    api
      .get<ConversationDetail>(`/conversations/${initialId}`)
      .then((c) => {
        if (cancelled) return;
        const ui = c.messages.map((m, i) => fromApi(m, c.messages[i - 1]?.content));
        setMessages(ui);
        const lastAssistant = [...ui].reverse().find((m) => m.role === "assistant");
        if (lastAssistant) setFocus({ msgId: lastAssistant.id, sourceId: null });
      })
      .catch((e) => !cancelled && setLoadError(e))
      .finally(() => !cancelled && setLoadingConv(false));
    return () => {
      cancelled = true;
    };
  }, [initialId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const patchLast = (patch: Partial<UiMessage> | ((m: UiMessage) => Partial<UiMessage>)) =>
    setMessages((ms) => {
      const last = ms[ms.length - 1];
      if (!last) return ms;
      const p = typeof patch === "function" ? patch(last) : patch;
      return [...ms.slice(0, -1), { ...last, ...p }];
    });

  const send = useCallback(
    async (text: string) => {
      const question = text.trim();
      if (!question || streaming) return;
      setInput("");
      setStreaming(true);
      const tempId = `pending-${Date.now()}`;
      setMessages((ms) => [
        ...ms,
        { id: `${tempId}-u`, key: `${tempId}-u`, role: "user", content: question, sources: [], citations: [], grounded: true, latencyMs: null, feedback: null },
        { id: tempId, key: tempId, role: "assistant", content: "", sources: [], citations: [], grounded: true, latencyMs: null, feedback: null, streaming: true },
      ]);
      setFocus({ msgId: tempId, sourceId: null });
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const res = await fetch("/api/v1/chat/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: question, conversation_id: conversationId }),
          signal: controller.signal,
        });
        if (!res.ok) throw await parseError(res);
        for await (const { event, data } of readSse(res)) {
          const d = data as Record<string, unknown>;
          if (event === "start" && !conversationId) {
            const id = d.conversation_id as string;
            setConversationId(id);
            window.history.replaceState(null, "", `/assistant/${id}`);
          } else if (event === "sources") {
            patchLast({ sources: d.sources as Source[], rewrittenQuery: d.rewritten ? (d.query as string) : undefined });
          } else if (event === "token") {
            patchLast((m) => ({ content: m.content + (d.text as string) }));
          } else if (event === "done") {
            const id = d.message_id as string;
            patchLast({ id, streaming: false, citations: d.citations as Source[], grounded: d.grounded as boolean, latencyMs: d.latency_ms as number });
            setFocus({ msgId: id, sourceId: null });
          } else if (event === "error") {
            patchLast({ streaming: false, error: d.message as string });
          }
        }
      } catch (e) {
        if ((e as Error).name === "AbortError") patchLast({ streaming: false, error: "Stopped." });
        else patchLast({ streaming: false, error: errorMessage(e) });
      } finally {
        patchLast({ streaming: false });
        setStreaming(false);
        abortRef.current = null;
        void conversations.reload();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversationId, streaming],
  );

  async function feedback(m: UiMessage, rating: 1 | -1) {
    if (m.id.startsWith("pending")) return;
    try {
      await api.post("/feedback", { message_id: m.id, rating });
      setMessages((ms) => ms.map((x) => (x.id === m.id ? { ...x, feedback: rating } : x)));
      notify(rating === 1 ? "Thanks, marked as helpful" : "Thanks, marked as not helpful");
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }

  function newConversation() {
    abortRef.current?.abort();
    setConversationId(null);
    setMessages([]);
    setFocus(null);
    window.history.pushState(null, "", "/assistant");
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  };

  const focused = messages.find((m) => m.id === focus?.msgId && m.role === "assistant");
  const cited = new Set(focused?.citations.map((c) => c.id) ?? []);

  useEffect(() => {
    if (!focus?.sourceId) return;
    // The drawer renders after it opens, so wait a frame before scrolling to the cited passage.
    const id = window.requestAnimationFrame(() =>
      document.getElementById(`${sourcesOpen ? "drawer-" : ""}source-${focus.sourceId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
    );
    return () => window.cancelAnimationFrame(id);
  }, [focus, sourcesOpen]);

  // On narrow screens the sources column is hidden, so a citation opens the sources drawer instead.
  const cite = (msgId: string, sourceId: string) => {
    setFocus({ msgId, sourceId });
    if (!window.matchMedia(WIDE).matches) setSourcesOpen(true);
  };

  const conversationList = (onPick?: () => void) => (
    <ConversationList
      conversations={conversations.data}
      loading={conversations.loading}
      activeId={conversationId}
      onNew={() => {
        newConversation();
        onPick?.();
      }}
      onChanged={() => void conversations.reload()}
      onDeleted={(id) => {
        void conversations.reload();
        if (id === conversationId) newConversation();
      }}
    />
  );

  const sourcesPanel = (prefix: string) =>
    focused?.sources.length ? (
      <SourceList sources={focused.sources} cited={cited} highlight={focus?.sourceId ?? null} idPrefix={prefix} />
    ) : (
      <Notice>Passages retrieved for an answer are listed here. Select a citation chip to jump to its source.</Notice>
    );

  return (
    <div className="flex h-full gap-3 p-0 md:p-3">
      <aside className="glass hidden w-64 shrink-0 overflow-hidden rounded-2xl md:block lg:w-60" aria-label="Conversations">
        {conversationList()}
      </aside>
      <Drawer open={historyOpen} onOpenChange={setHistoryOpen} title="Conversations">
        {conversationList(() => setHistoryOpen(false))}
      </Drawer>
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 px-3 pt-2 xl:hidden">
          <button onClick={() => setHistoryOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-md px-3 text-[13px] text-fg-muted hover:bg-surface-2 hover:text-fg md:hidden">
            <History className="h-4 w-4" aria-hidden /> History
          </button>
          <button onClick={() => setSourcesOpen(true)} className="ml-auto inline-flex h-11 items-center gap-2 rounded-md px-3 text-[13px] text-fg-muted hover:bg-surface-2 hover:text-fg">
            <PanelRight className="h-4 w-4" aria-hidden /> Sources
            {focused?.sources.length ? <span className="rounded-full bg-accent/15 px-1.5 text-[11px] text-accent tabular-nums">{focused.sources.length}</span> : null}
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
            {loadError && <ErrorState error={loadError} />}
            {loadingConv ? (
              <div className="space-y-4"><Skeleton className="ml-auto h-10 w-2/3" /><Skeleton className="h-28 w-full" /></div>
            ) : messages.length === 0 ? (
              <div className="space-y-8 pt-[6vh] text-center sm:pt-[10vh]">
                <div className="space-y-3">
                  <h1 className="text-gradient text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">Ask your knowledge base</h1>
                  <p className="mx-auto max-w-xl text-sm leading-relaxed text-fg-muted">
                    Answers are generated only from your organization&apos;s documents and cite the passages they use. If the documents
                    don&apos;t cover a question, the assistant says so.
                  </p>
                </div>
                <div className="mx-auto flex max-w-2xl flex-col gap-2.5 text-left">
                  {SUGGESTIONS.map(({ text, tag, icon: Icon }) => (
                    <button key={text} onClick={() => void send(text)}
                      className="glass group flex min-h-14 items-center gap-3 rounded-xl px-4 py-3 text-[14px] text-fg transition-[border-color,box-shadow] hover:border-accent/50 hover:shadow-[0_0_0_1px_var(--accent-soft),0_0_24px_-10px_var(--accent)]">
                      <Icon className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                      <span className="flex-1">{text}</span>
                      <span className="hidden rounded-full border border-line px-2.5 py-0.5 text-xs text-fg-muted sm:inline">{tag}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ol className="space-y-7">
                <AnimatePresence initial={false}>
                  {messages.map((m) => (
                    <motion.li key={m.key ?? m.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
                      {m.role === "user" ? (
                        <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md border border-accent/25 bg-accent/10 px-4 py-2.5 text-[14px] whitespace-pre-wrap shadow-edge">{m.content}</div>
                      ) : (
                        <div onFocusCapture={() => setFocus((f) => (f?.msgId === m.id ? f : { msgId: m.id, sourceId: null }))}>
                          <AssistantMessage m={m} onCite={cite} onFeedback={(x, r) => void feedback(x, r)} />
                        </div>
                      )}
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ol>
            )}
            <div ref={bottomRef} />
          </div>
        </div>
        <div className="px-3 pt-2 pb-3 sm:px-6 sm:pb-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
            className="group/prompt mx-auto max-w-3xl rounded-2xl bg-line p-px transition-[background] focus-within:bg-[linear-gradient(90deg,var(--accent),var(--ai))]"
          >
            <div className="flex items-end gap-2 rounded-[15px] bg-surface p-2 shadow-[var(--edge),0_12px_40px_-16px_rgb(0_0_0/0.5)]">
              <label htmlFor="chat-input" className="sr-only">Message</label>
              <textarea
                id="chat-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKey}
                rows={1}
                maxLength={4000}
                placeholder={messages.length ? "Ask a follow-up" : "Ask about your documentation"}
                className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] outline-none placeholder:text-fg-subtle sm:text-[14px]"
              />
              {streaming ? (
                <button type="button" onClick={() => abortRef.current?.abort()} className="grid h-11 w-11 place-items-center rounded-xl border border-line hover:bg-surface-2 sm:h-10 sm:w-10" aria-label="Stop generating">
                  <Square className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button type="submit" disabled={!input.trim()}
                  className="grid h-11 w-11 place-items-center rounded-xl bg-accent text-accent-fg shadow-[0_0_20px_-6px_var(--accent)] transition-[box-shadow,opacity] hover:shadow-glow disabled:opacity-40 disabled:shadow-none sm:h-10 sm:w-10" aria-label="Send">
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </form>
          <p className="mx-auto mt-2 hidden max-w-3xl text-[11px] text-fg-subtle sm:block">Enter to send, Shift+Enter for a new line.</p>
        </div>
      </section>
      <aside className="glass hidden w-80 shrink-0 overflow-y-auto rounded-2xl p-4 xl:block" aria-label="Sources">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Sources</h2>
          {focused?.sources.length ? (
            <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-fg-muted tabular-nums">{cited.size} of {focused.sources.length} cited</span>
          ) : null}
        </div>
        {sourcesPanel("")}
      </aside>
      <Drawer open={sourcesOpen} onOpenChange={setSourcesOpen} title="Sources" side="right">
        <div className="p-4">{sourcesPanel("drawer-")}</div>
      </Drawer>
    </div>
  );
}
