"use client";

import { createContext, type FormEvent, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, History, Loader2, MessageSquarePlus, Send, Sparkles, Trash2, X } from "lucide-react";
import { Button, cn, ErrorState, errorMessage, HelenAnswer, Skeleton } from "@bitocard/admin-ui";
import { AppLink } from "@bitocard/admin-ui/shell";
import { onApiFailure } from "@bitocard/api-client";
import {
  type HelenAttentionItem,
  type HelenErrorContext,
  useAskResellerHelenMutation,
  useDeleteResellerHelenThreadMutation,
  useHelenAttentionQuery,
  useResellerHelenQuery,
  useResellerHelenThreadQuery,
  useResellerHelenThreadsQuery,
} from "@bitocard/api-client/reseller";
import { useReseller } from "./reseller";

/**
 * Helen in SHQ: BitoCard's assistant for the reseller's team. She knows this account (orders, API calls and errors,
 * webhooks, stores, disputes, tickets and, for roles that see it, the wallet) and BitoCard's public API docs, and never
 * acts. She is asked from the header (Ask Helen), on her own page (/helen), and SHQ calls her up when something goes
 * wrong: a request the API refused while the person was working, or a new failure on the account (a failed order or
 * sandbox API call, a failing webhook, a new dispute or chargeback), offered as a card to ask her about it.
 */

type Pending = { message: string; context?: HelenErrorContext };
type HelenControls = {
  enabled: boolean;
  open: boolean;
  threadId: string | null;
  /** The question on its way, shown until her answer comes. */
  asking: Pending | null;
  problem: string | null;
  setOpen(open: boolean): void;
  setThreadId(id: string | null): void;
  /** Asks in the conversation open now (a new one when none). */
  send(question: Pending): Promise<boolean>;
  /** Opens the panel on a new conversation and asks (an error card, a suggestion elsewhere). */
  ask(message: string, context?: HelenErrorContext): void;
};

const HelenContext = createContext<HelenControls | null>(null);
export const useHelen = () => useContext(HelenContext);

export const helenSuggestions = ["What needs my attention right now?", "Why did my last order fail?", "Are my webhooks working?", "What do I still need to do to go live?"];

/** Holds the panel, the open conversation and the question on its way; mounted once in the console layout. */
export function HelenProvider({ children }: { children: ReactNode }) {
  const status = useResellerHelenQuery();
  const [askHelen] = useAskResellerHelenMutation();
  const [open, setOpen] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [asking, setAsking] = useState<Pending | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = useCallback(
    async (question: Pending, thread: string | null) => {
      setProblem(null);
      setAsking(question);
      try {
        const result = await askHelen({ message: question.message, ...(thread ? { thread_id: thread } : {}), ...(question.context ? { context: question.context } : {}) }).unwrap();
        setThreadId(result.id);
        return true;
      } catch (error) {
        setProblem(errorMessage(error));
        return false;
      } finally {
        setAsking(null);
      }
    },
    [askHelen],
  );
  const send = useCallback((question: Pending) => run(question, threadId), [run, threadId]);
  const ask = useCallback(
    (message: string, context?: HelenErrorContext) => {
      setThreadId(null);
      setOpen(true);
      void run({ message, context }, null);
    },
    [run],
  );
  const choose = useCallback((id: string | null) => {
    setProblem(null);
    setThreadId(id);
  }, []);
  const value = useMemo<HelenControls>(
    () => ({ enabled: Boolean(status.data?.enabled), open, threadId, asking, problem, setOpen, setThreadId: choose, send, ask }),
    [status.data?.enabled, open, threadId, asking, problem, choose, send, ask],
  );
  return (
    <HelenContext.Provider value={value}>
      {children}
      {value.enabled ? (
        <>
          <HelenPanel />
          <HelenWatcher />
        </>
      ) : null}
    </HelenContext.Provider>
  );
}

/** Helen's face: a gradient disc with her spark. */
export function HelenMark({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-violet-500 via-fuchsia-500 to-brand-500 text-white shadow-sm", className ?? "size-8")}>
      <Sparkles className="size-1/2" />
    </span>
  );
}

/** The header's Ask Helen button (shown only where she answers). */
export function HelenButton() {
  const helen = useHelen();
  if (!helen?.enabled) return null;
  return (
    <button
      type="button"
      onClick={() => helen.setOpen(true)}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-3 text-xs font-semibold text-violet-800 hover:border-violet-300 hover:bg-violet-100"
    >
      <Sparkles className="size-4 text-violet-600" aria-hidden />
      <span className="hidden sm:inline">Ask Helen</span>
    </button>
  );
}

/** The conversation open in Helen's panel or page: messages, her answers with what she read, and the box to ask. */
export function HelenConversation({ compact = false }: { compact?: boolean }) {
  const helen = useHelen();
  const threadId = helen?.threadId ?? null;
  const thread = useResellerHelenThreadQuery(threadId ?? "", { skip: !threadId });
  const [draft, setDraft] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const data = threadId ? thread.data : null;
  const asked = helen?.asking ?? null;

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [data?.messages.length, asked]);

  const send = (question: Pending) => {
    if (!helen || helen.asking) return;
    void helen.send(question).then(ok => {
      if (!ok) setDraft(question.message);
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const message = draft.trim();
    if (!message) return;
    setDraft("");
    send({ message });
  };

  const messages = data?.messages ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={cn("min-h-0 flex-1 space-y-4 overflow-y-auto", compact ? "px-4 py-4" : "py-2")}>
        {threadId && thread.isLoading && !data ? <Skeleton className="h-24" /> : null}
        {threadId && thread.error && !data ? <ErrorState message={errorMessage(thread.error)} /> : null}
        {!messages.length && !asked ? (
          <div className="space-y-3">
            <div className="flex items-start gap-3 rounded-2xl bg-gradient-to-br from-violet-50 to-fuchsia-50 p-4 ring-1 ring-violet-100">
              <HelenMark />
              <p className="text-sm text-ink">
                Hi, I’m Helen. I know your account: your orders, API calls and errors, webhooks, stores, disputes and tickets. Ask me what happened, why something failed or how to do something, and I’ll show you where to fix it. I never change anything for you.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {helenSuggestions.map(suggestion => (
                <button key={suggestion} type="button" onClick={() => send({ message: suggestion })} className="rounded-full border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink hover:border-violet-300 hover:text-violet-800">
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {messages.map(message =>
          message.role === "user" ? (
            <div key={message.id} className="ml-auto max-w-[85%] space-y-1">
              {message.context ? <ErrorChip context={message.context} /> : null}
              <p className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-navy-900 px-3.5 py-2 text-sm text-white">{message.body}</p>
            </div>
          ) : (
            <div key={message.id} className="flex items-start gap-2.5">
              <HelenMark className="size-7" />
              <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md bg-white px-3.5 py-3 ring-1 ring-line">
                <HelenAnswer text={message.body} sources={message.sources} />
                {message.sources.length ? (
                  <p className="mt-3 border-t border-line pt-2 text-[11px] text-muted">
                    Read:{" "}
                    {message.sources.map((source, index) => (
                      <span key={source.n}>
                        {index ? " · " : ""}
                        {source.link ? (
                          <AppLink href={source.link} className="hover:text-violet-700 hover:underline">
                            [{source.n}] {source.title}
                          </AppLink>
                        ) : (
                          `[${source.n}] ${source.title}`
                        )}
                      </span>
                    ))}
                  </p>
                ) : null}
              </div>
            </div>
          ),
        )}
        {asked ? (
          <>
            <div className="ml-auto max-w-[85%] space-y-1">
              {asked.context ? <ErrorChip context={asked.context} /> : null}
              <p className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-navy-900 px-3.5 py-2 text-sm text-white">{asked.message}</p>
            </div>
            <div role="status" className="flex items-center gap-2.5 text-sm text-muted">
              <HelenMark className="size-7" />
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Helen is looking into your account…
            </div>
          </>
        ) : null}
        {helen?.problem ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{helen.problem}</p> : null}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className={cn("flex items-end gap-2 border-t border-line bg-white", compact ? "p-3" : "pt-3")}>
        <label htmlFor="helen-question" className="sr-only">
          Ask Helen
        </label>
        <textarea
          id="helen-question"
          value={draft}
          rows={2}
          maxLength={4000}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="Ask about an order, an error, a webhook…"
          className="min-h-11 flex-1 resize-none rounded-xl border border-line px-3 py-2 text-sm text-ink focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
        />
        <Button type="submit" disabled={!draft.trim() || Boolean(asked)} aria-label="Send to Helen">
          <Send className="size-4" aria-hidden />
        </Button>
      </form>
    </div>
  );
}

function ErrorChip({ context }: { context: HelenErrorContext }) {
  return (
    <p className="flex items-center justify-end gap-1.5 text-[11px] text-red-700">
      <AlertTriangle className="size-3.5" aria-hidden />
      {[context.method, context.path].filter(Boolean).join(" ")} {context.status ? `· ${context.status}` : ""} {context.code ? `· ${context.code}` : ""}
    </p>
  );
}

/** The person's earlier conversations with Helen, to open or delete. */
export function HelenThreads({ current, onOpen }: { current: string | null; onOpen(id: string | null): void }) {
  const threads = useResellerHelenThreadsQuery();
  const [remove] = useDeleteResellerHelenThreadMutation();
  if (threads.error && !threads.data) return <ErrorState message={errorMessage(threads.error)} />;
  return (
    <div className="space-y-1">
      <button type="button" onClick={() => onOpen(null)} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-violet-800 hover:bg-violet-50">
        <MessageSquarePlus className="size-4" aria-hidden />
        New conversation
      </button>
      {threads.data?.data.map(thread => (
        <div key={thread.id} className={cn("group flex items-center gap-1 rounded-xl", thread.id === current ? "bg-violet-50" : "hover:bg-canvas")}>
          <button type="button" onClick={() => onOpen(thread.id)} className="min-w-0 flex-1 px-3 py-2 text-left">
            <span className="block truncate text-sm text-ink">{thread.title}</span>
            <span className="block text-[11px] text-muted">{new Date(thread.updated_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
          </button>
          <button
            type="button"
            aria-label={`Delete “${thread.title}”`}
            onClick={() => {
              void remove(thread.id);
              if (thread.id === current) onOpen(null);
            }}
            className="mr-1 rounded-lg p-1.5 text-subtle hover:bg-white hover:text-red-700"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

/** The panel sliding in from the right (a sheet from the bottom on phones). */
function HelenPanel() {
  const helen = useHelen()!;
  const dialog = useRef<HTMLDialogElement>(null);
  const [history, setHistory] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (helen.open && !node.open) node.showModal?.();
    if (!helen.open && node.open) node.close?.();
  }, [helen.open]);
  return (
    <dialog
      ref={dialog}
      aria-label="Ask Helen"
      onClose={() => helen.setOpen(false)}
      onClick={event => {
        if (event.target === dialog.current) helen.setOpen(false);
      }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 h-[88dvh] max-h-none w-full max-w-none rounded-t-3xl bg-canvas p-0 shadow-2xl backdrop:bg-navy-950/30 sm:inset-y-0 sm:left-auto sm:right-0 sm:h-dvh sm:w-[30rem] sm:rounded-none sm:rounded-l-3xl"
    >
      {helen.open ? (
        <div className="flex h-full flex-col">
          <header className="flex items-center gap-3 border-b border-line bg-white px-4 py-3">
            <HelenMark className="size-9" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-ink">Helen</h2>
              <p className="truncate text-xs text-muted">BitoCard’s assistant · knows your account, never acts for you</p>
            </div>
            <button type="button" aria-label="Your conversations" aria-pressed={history} onClick={() => setHistory(value => !value)} className="rounded-lg p-2 text-muted hover:bg-canvas hover:text-ink">
              <History className="size-4" aria-hidden />
            </button>
            <button type="button" aria-label="Close Helen" onClick={() => helen.setOpen(false)} className="rounded-lg p-2 text-muted hover:bg-canvas hover:text-ink">
              <X className="size-4" aria-hidden />
            </button>
          </header>
          {history ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <HelenThreads
                current={helen.threadId}
                onOpen={id => {
                  helen.setThreadId(id);
                  setHistory(false);
                }}
              />
            </div>
          ) : (
            <HelenConversation compact />
          )}
          <p className="border-t border-line bg-white px-4 py-2 text-[11px] text-muted">
            Helen is an AI and can be wrong: check before you act. <AppLink href="/helen" className="font-semibold text-violet-700 hover:underline" onClick={() => helen.setOpen(false)}>Open full page</AppLink>
          </p>
        </div>
      ) : null}
    </dialog>
  );
}

type Offer = { key: string; title: string; detail: string; link?: string; ask: string; context?: HelenErrorContext; noticed?: boolean };

/** Requests the person's own actions that SHQ should not offer help with (lookups that answer 404 while typing, Helen herself). */
const quiet = (failure: { error: { status: number; code: string } }) => failure.error.status === 404 || failure.error.code === "step_up_required" || failure.error.code === "mfa_required";
const seenKey = (resellerId: string) => `bc_helen_seen_${resellerId}`;

/**
 * Calls Helen up when something goes wrong: a request refused while the person works (shown at once), and new
 * problems on the account found by polling her feed every minute (each shown once on this browser). One card at a
 * time; Dismiss or Ask Helen.
 */
function HelenWatcher() {
  const helen = useHelen()!;
  const { membership, mode } = useReseller();
  const resellerId = membership.reseller.id;
  const [failure, setFailure] = useState<Offer | null>(null);
  const [since] = useState(() => new Date(Date.now() - 15 * 60_000).toISOString());
  const recent = useRef(new Map<string, number>());
  const attention = useHelenAttentionQuery({ since }, { pollingInterval: 60_000, skipPollingIfUnfocused: true });
  // What this browser has already been offered (dismissed or asked about), so each problem is offered once.
  const [seen, setSeen] = useState<string[]>(() => {
    try {
      return JSON.parse(window.localStorage.getItem(seenKey(resellerId)) ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  const markSeen = (key: string) => {
    const next = [key, ...seen].slice(0, 200);
    setSeen(next);
    try {
      window.localStorage.setItem(seenKey(resellerId), JSON.stringify(next));
    } catch {
      // Private browsing: offered again next visit, nothing more.
    }
  };

  useEffect(
    () =>
      onApiFailure(failure => {
        if (quiet(failure)) return;
        const signature = `${failure.error.code}:${failure.url.replace(/\?.*$/, "")}`;
        const last = recent.current.get(signature) ?? 0;
        if (Date.now() - last < 60_000) return;
        recent.current.set(signature, Date.now());
        const path = failure.url.replace(/\?.*$/, "");
        setFailure({
          key: `failure:${signature}:${Date.now()}`,
          title: "Something went wrong",
          detail: failure.error.message,
          ask: `This just failed for me: ${failure.method} ${path} answered ${failure.error.status || "no answer"} (${failure.error.code}): “${failure.error.message}”. What does it mean and how do I fix it?`,
          context: { kind: "error", method: failure.method, path, status: failure.error.status || undefined, code: failure.error.code, message: failure.error.message, request_id: failure.error.requestId, page: window.location.pathname },
        });
      }),
    [],
  );

  const fresh = (attention.data?.data ?? []).find((item: HelenAttentionItem) => !seen.includes(item.key));
  const offer: Offer | null = failure ?? (fresh ? { key: fresh.key, title: `Helen noticed: ${fresh.title}`, detail: fresh.detail, link: fresh.link, ask: fresh.ask, noticed: true } : null);
  const close = () => {
    if (!offer) return;
    if (offer.noticed) markSeen(offer.key);
    else setFailure(null);
  };

  if (!offer || helen.open) return null;
  return (
    <div role="alert" aria-live="assertive" className="fixed bottom-4 right-4 z-40 w-[min(24rem,calc(100vw-2rem))] rounded-2xl bg-white p-4 shadow-2xl ring-1 ring-violet-200">
      <div className="flex items-start gap-3">
        <HelenMark className="size-9" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">{offer.title}</p>
          <p className="mt-0.5 line-clamp-3 text-xs text-muted">{offer.detail}</p>
          <p className="mt-1 text-xs text-ink">Want me to look into it{mode === "test" ? " in your sandbox" : ""}?</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={() => {
                helen.ask(offer.ask, offer.context);
                close();
              }}
            >
              <Sparkles className="size-4" aria-hidden />
              Ask Helen
            </Button>
            {offer.link ? (
              <AppLink href={offer.link} onClick={close} className="text-xs font-semibold text-violet-700 hover:underline">
                Open it
              </AppLink>
            ) : null}
            <button type="button" onClick={close} className="ml-auto text-xs font-semibold text-muted hover:text-ink">
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
