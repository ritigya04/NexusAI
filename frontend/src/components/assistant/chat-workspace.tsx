"use client";

import { ArrowUp, Check, Copy, Square, ThumbsDown, ThumbsUp } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Answer } from "@/components/assistant/answer";
import { ConversationList } from "@/components/assistant/conversation-list";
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
  "How do we roll back a failed deployment?",
  "What does a connection pool exhausted error mean for checkout?",
  "Which error codes are safe to retry?",
];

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

function SourceList({ sources, cited, highlight }: { sources: Source[]; cited: Set<string>; highlight: string | null }) {
  return (
    <ol className="space-y-2">
      {sources.map((s) => (
        <li
          key={s.id}
          id={`source-${s.id}`}
          className={cn(
            "rounded-md border px-3 py-2 transition-colors",
            highlight === s.id ? "border-docs bg-docs/5" : "border-line",
            !cited.has(s.id) && "opacity-70",
          )}
        >
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono text-docs">{s.id}</span>
            <Link href={`/knowledge/${s.document_id}`} className="min-w-0 flex-1 truncate font-medium text-fg hover:underline">
              {s.title}
            </Link>
          </div>
          <p className="mt-0.5 text-[11px] text-fg-subtle">
            {[s.page && `page ${s.page}`, s.section, cited.has(s.id) ? "cited" : "retrieved, not cited"].filter(Boolean).join(", ")}
          </p>
          <p className="mt-1.5 line-clamp-4 text-xs text-fg-muted">{s.snippet}</p>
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
              className="rounded p-1 hover:bg-surface-2 hover:text-fg"
              aria-label="Copy answer"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
            <button onClick={() => onFeedback(m, 1)} className={cn("rounded p-1 hover:bg-surface-2 hover:text-fg", m.feedback === 1 && "text-success")} aria-label="Helpful" aria-pressed={m.feedback === 1}>
              <ThumbsUp className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => onFeedback(m, -1)} className={cn("rounded p-1 hover:bg-surface-2 hover:text-fg", m.feedback === -1 && "text-danger")} aria-label="Not helpful" aria-pressed={m.feedback === -1}>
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
    if (focus?.sourceId) document.getElementById(`source-${focus.sourceId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focus]);

  return (
    <div className="flex h-full">
      <aside className="hidden w-64 shrink-0 border-r border-line md:block">
        <ConversationList
          conversations={conversations.data}
          loading={conversations.loading}
          activeId={conversationId}
          onNew={newConversation}
          onChanged={() => void conversations.reload()}
          onDeleted={(id) => {
            void conversations.reload();
            if (id === conversationId) newConversation();
          }}
        />
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
            {loadError && <ErrorState error={loadError} />}
            {loadingConv ? (
              <div className="space-y-4"><Skeleton className="ml-auto h-10 w-2/3" /><Skeleton className="h-28 w-full" /></div>
            ) : messages.length === 0 ? (
              <div className="space-y-6 pt-[8vh]">
                <div className="space-y-2">
                  <h1 className="text-2xl font-semibold tracking-[-0.015em]">Ask your knowledge base</h1>
                  <p className="max-w-xl text-[13px] text-fg-muted">
                    Answers are generated only from your organization&apos;s documents and cite the passages they use. If the documents
                    don&apos;t cover a question, the assistant says so.
                  </p>
                </div>
                <div className="flex flex-col items-start gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} onClick={() => void send(s)} className="rounded-md border border-line px-3 py-1.5 text-left text-[13px] text-fg-muted hover:border-line-strong hover:text-fg">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ol className="space-y-6">
                <AnimatePresence initial={false}>
                  {messages.map((m) => (
                    <motion.li key={m.key ?? m.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
                      {m.role === "user" ? (
                        <div className="ml-auto w-fit max-w-[85%] rounded-lg bg-surface-2 px-3.5 py-2 text-[14px] whitespace-pre-wrap">{m.content}</div>
                      ) : (
                        <div onFocusCapture={() => setFocus({ msgId: m.id, sourceId: null })}>
                          <AssistantMessage m={m} onCite={(msgId, sourceId) => setFocus({ msgId, sourceId })} onFeedback={(x, r) => void feedback(x, r)} />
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
        <div className="border-t border-line bg-bg px-4 py-3 sm:px-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
            className="mx-auto flex max-w-3xl items-end gap-2 rounded-lg border border-line bg-surface p-2 focus-within:border-accent"
          >
            <label htmlFor="chat-input" className="sr-only">Message</label>
            <textarea
              id="chat-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKey}
              rows={1}
              maxLength={4000}
              placeholder={messages.length ? "Ask a follow-up" : "Ask about your documentation"}
              className="max-h-40 min-h-8 flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[14px] outline-none placeholder:text-fg-subtle"
            />
            {streaming ? (
              <button type="button" onClick={() => abortRef.current?.abort()} className="flex h-8 w-8 items-center justify-center rounded-md border border-line hover:bg-surface-2" aria-label="Stop generating">
                <Square className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button type="submit" disabled={!input.trim()} className="flex h-8 w-8 items-center justify-center rounded-md bg-accent text-accent-fg disabled:opacity-40" aria-label="Send">
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </form>
          <p className="mx-auto mt-1.5 max-w-3xl text-[11px] text-fg-subtle">Enter to send, Shift+Enter for a new line.</p>
        </div>
      </section>
      <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-line p-4 xl:block" aria-label="Sources">
        <h2 className="mb-3 text-[13px] font-semibold">Sources</h2>
        {focused?.sources.length ? (
          <SourceList sources={focused.sources} cited={cited} highlight={focus?.sourceId ?? null} />
        ) : (
          <Notice>Passages retrieved for an answer are listed here. Select a citation chip to jump to its source.</Notice>
        )}
      </aside>
    </div>
  );
}
