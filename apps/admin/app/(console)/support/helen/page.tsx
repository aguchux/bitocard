"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Database, Loader2, MessageSquarePlus, RefreshCw, SendHorizontal, Sparkles, Trash2 } from "lucide-react";
import { Button, Card, CardHeader, DataTable, Notice, PageHeader, Skeleton, errorMessage, formatRelative } from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  type HelenIndexSource,
  type HelenMessage,
  useAskHelenMutation,
  useDeleteHelenThreadMutation,
  useHelenIndexQuery,
  useHelenSettingsQuery,
  useHelenThreadQuery,
  useHelenThreadsQuery,
  useRunHelenIndexMutation,
} from "@bitocard/api-client/admin";

const suggestions = [
  "How does a bank deposit get credited to a customer’s wallet?",
  "Which orders failed today, and why?",
  "What happens when a chargeback is lost?",
  "How many tickets are waiting for BitoCard?",
];

/** An admin-app path or an outside address as a link; [n] citations stay as they are. */
function AnswerText({ text }: { text: string }) {
  const parts = text.split(/(\/(?:orders|resellers|support|storefront|catalog|settings|verifications|activity|reports)(?:[^\s),;]*[^\s),;.:!?])?)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
      {parts.map((part, index) =>
        index % 2 ? (
          <AppLink key={index} href={part} className="font-semibold text-brand-600 hover:underline">
            {part}
          </AppLink>
        ) : (
          part
        ),
      )}
    </p>
  );
}

function Message({ message }: { message: HelenMessage }) {
  if (message.role === "user") {
    return (
      <li className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-brand-500 px-4 py-2.5 text-sm text-white">{message.body}</p>
      </li>
    );
  }
  return (
    <li className="flex gap-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-violet-100 text-violet-700" aria-hidden>
        <Sparkles className="size-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-xs text-muted">
          <span className="font-semibold text-ink">Helen</span> · {formatRelative(message.created_at)}
        </p>
        <div className="rounded-2xl rounded-tl-md bg-violet-50 px-4 py-3 ring-1 ring-violet-100">
          <AnswerText text={message.body} />
        </div>
        {message.sources.length ? (
          <details className="text-xs text-muted">
            <summary className="cursor-pointer font-semibold text-ink">What Helen read ({message.sources.length})</summary>
            <ol className="mt-2 space-y-1">
              {message.sources.map(source => (
                <li key={source.n}>
                  [{source.n}]{" "}
                  {source.link ? (
                    <AppLink href={source.link} className="font-medium text-brand-600 hover:underline">
                      {source.title}
                    </AppLink>
                  ) : (
                    <span className="font-medium text-ink">{source.title}</span>
                  )}
                </li>
              ))}
            </ol>
          </details>
        ) : null}
      </div>
    </li>
  );
}

/** One conversation (or a new one), with the composer. */
function Conversation({ threadId, onThread }: { threadId: string | null; onThread: (id: string) => void }) {
  const thread = useHelenThreadQuery(threadId ?? "", { skip: !threadId });
  const [ask, askState] = useAskHelenMutation();
  const [body, setBody] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const messages = threadId ? (thread.data?.messages ?? []) : [];
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length, pending]);

  const send = async (text: string, event?: FormEvent) => {
    event?.preventDefault();
    const question = text.trim();
    if (!question || askState.isLoading) return;
    setPending(question);
    setBody("");
    const answered = await ask({ message: question, ...(threadId ? { thread_id: threadId } : {}) })
      .unwrap()
      .catch(() => null);
    setPending(null);
    if (answered) onThread(answered.id);
    else setBody(question);
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send(body);
    }
  };

  return (
    <Card className="flex min-h-[32rem] flex-col p-4 sm:p-5">
      <ol className="flex-1 space-y-4 overflow-y-auto pb-4" aria-label="Conversation with Helen" aria-live="polite">
        {threadId && thread.isLoading ? <Skeleton className="h-40 w-full" /> : null}
        {!messages.length && !pending && !(threadId && thread.isLoading) ? (
          <li className="space-y-4 py-6 text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-violet-100 text-violet-700" aria-hidden>
              <Sparkles className="size-6" />
            </span>
            <div>
              <p className="font-display text-lg font-bold text-ink">Ask Helen anything about BitoCard</p>
              <p className="mx-auto max-w-md text-sm text-muted">
                How a process works, what happened to an order, a reseller or a customer, what a ticket is about, how many of something there are. She reads BitoCard’s records and guides, only what your roles allow, and says where she found it.
              </p>
            </div>
            <div className="mx-auto flex max-w-2xl flex-wrap justify-center gap-2">
              {suggestions.map(item => (
                <button key={item} type="button" onClick={() => void send(item)} className="rounded-full bg-white px-3 py-1.5 text-xs font-medium text-ink ring-1 ring-line hover:bg-slate-50">
                  {item}
                </button>
              ))}
            </div>
          </li>
        ) : null}
        {messages.map(message => (
          <Message key={message.id} message={message} />
        ))}
        {pending ? (
          <>
            <li className="flex justify-end">
              <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-brand-500 px-4 py-2.5 text-sm text-white">{pending}</p>
            </li>
            <li className="flex items-center gap-2 text-sm text-violet-700" role="status">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Helen is looking into it…
            </li>
          </>
        ) : null}
        <div ref={end} />
      </ol>
      {askState.error ? <Notice tone="red">{errorMessage(askState.error)}</Notice> : null}
      <form onSubmit={event => void send(body, event)} className="mt-2" noValidate>
        <div className="flex items-end gap-2 rounded-2xl border border-line bg-white p-1.5 focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-100">
          <label htmlFor="helen-question" className="sr-only">
            Your question
          </label>
          <textarea
            id="helen-question"
            rows={2}
            maxLength={4000}
            value={body}
            placeholder="Ask Helen: a process, an order, a reseller, a reference like T-000123…"
            onChange={event => setBody(event.target.value)}
            onKeyDown={onKey}
            className="max-h-40 min-h-12 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-sm text-ink outline-none placeholder:text-muted focus:ring-0"
          />
          <button type="submit" disabled={!body.trim() || askState.isLoading} className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-500 text-white hover:bg-brand-600 disabled:bg-slate-200 disabled:text-slate-400" aria-label="Ask">
            {askState.isLoading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <SendHorizontal className="size-4" aria-hidden />}
          </button>
        </div>
        <p className="mt-1 px-1 text-[11px] text-muted">Enter to ask · Shift+Enter for a new line · Helen reads, never acts: refunds, credits and changes are yours to make. On a ticket or chat, write @Helen to ask her there.</p>
      </form>
    </Card>
  );
}

/** What Helen reads: each source's records, pieces and embeddings, and running the index now (operations). */
function IndexCard() {
  const admin = useAdmin();
  const index = useHelenIndexQuery();
  const [run, runState] = useRunHelenIndexMutation();
  const sources = index.data?.sources ?? [];
  const records = sources.reduce((sum, source) => sum + source.records, 0);
  const pieces = sources.reduce((sum, source) => sum + source.pieces, 0);
  const embedded = sources.reduce((sum, source) => sum + source.embedded, 0);
  return (
    <Card>
      <CardHeader
        title="What Helen reads"
        description={
          index.data
            ? `${records.toLocaleString("en-GB")} records and guide sections in ${pieces.toLocaleString("en-GB")} pieces; ${index.data.embedding_model ? `${embedded.toLocaleString("en-GB")} searchable by meaning (${index.data.embedding_model})` : "searched by words and references only (no embedding model)"}. Brought up to date every 10 minutes.`
            : "Loading…"
        }
        actions={
          can(admin, "operations") ? (
            <Button variant="secondary" size="sm" icon={<RefreshCw className="size-4" aria-hidden />} loading={runState.isLoading || index.data?.running} onClick={() => void run()}>
              Update now
            </Button>
          ) : null
        }
      />
      {runState.error ? <Notice tone="red">{errorMessage(runState.error)}</Notice> : null}
      <DataTable<HelenIndexSource>
        caption="Helen’s sources"
        rows={index.isLoading ? undefined : sources}
        loading={index.isLoading}
        error={index.error ? errorMessage(index.error) : null}
        onRetry={index.refetch}
        rowKey={row => row.kind}
        columns={[
          { key: "label", header: "Source", cell: row => <span className="font-medium text-ink">{row.label}</span> },
          { key: "records", header: "Records", align: "right", cell: row => row.records.toLocaleString("en-GB") },
          { key: "embedded", header: "By meaning", align: "right", hideOnMobile: true, cell: row => (row.pieces ? `${Math.round((row.embedded / row.pieces) * 100)}%` : "–") },
          { key: "run", header: "Last update", hideOnMobile: true, cell: row => (row.last_run_at ? formatRelative(row.last_run_at) : "Not yet") },
          { key: "error", header: "Problem", hideOnMobile: true, cell: row => (row.last_error ? <span className="text-red-700">{row.last_error.slice(0, 120)}</span> : "") },
        ]}
      />
    </Card>
  );
}

/**
 * Support > Helen: BitoCard's internal assistant for its admins and team. Each admin's own conversations on the left,
 * the open one on the right; what Helen reads below.
 */
export default function HelenPage() {
  return (
    <Suspense fallback={null}>
      <HelenConsole />
    </Suspense>
  );
}

function HelenConsole() {
  const router = useRouter();
  const params = useSearchParams();
  const threadId = params.get("thread");
  const settings = useHelenSettingsQuery();
  const threads = useHelenThreadsQuery();
  const [remove] = useDeleteHelenThreadMutation();
  const open = (id: string | null) => router.replace(id ? `/support/helen?thread=${id}` : "/support/helen");
  const list = threads.data?.data ?? [];
  return (
    <AdminShell section="support" current="/support/helen" crumbs={[{ label: "Support", href: "/support" }, { label: "Helen" }]}>
      <PageHeader
        title="Helen"
        description="BitoCard’s internal assistant for the team: ask how anything works, or about any order, reseller, customer, payment, ticket or chat. Only you see your conversations."
        actions={
          <Button variant="secondary" icon={<MessageSquarePlus className="size-4" aria-hidden />} onClick={() => open(null)}>
            New conversation
          </Button>
        }
      />
      {settings.data && !settings.data.enabled ? <Notice tone="amber" title="Helen is not set up yet">{settings.data.reason}</Notice> : null}
      <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <Card className="h-fit p-2">
          <p className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted uppercase">Your conversations</p>
          {threads.isLoading ? <Skeleton className="m-2 h-24" /> : null}
          {!threads.isLoading && !list.length ? <p className="px-3 py-3 text-sm text-muted">None yet. Ask your first question.</p> : null}
          <ul className="space-y-0.5">
            {list.map(thread => (
              <li key={thread.id} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => open(thread.id)}
                  aria-current={thread.id === threadId ? "page" : undefined}
                  className={`min-w-0 flex-1 rounded-xl px-3 py-2 text-left text-sm ${thread.id === threadId ? "bg-violet-50 font-semibold text-violet-900" : "text-ink hover:bg-slate-50"}`}
                >
                  <span className="block truncate">{thread.title}</span>
                  <span className="block text-xs font-normal text-muted">{formatRelative(thread.updated_at)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void remove(thread.id);
                    if (thread.id === threadId) open(null);
                  }}
                  className="grid size-8 shrink-0 place-items-center rounded-lg text-muted opacity-60 hover:bg-red-50 hover:text-red-700 group-hover:opacity-100"
                  aria-label={`Delete “${thread.title}”`}
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <Conversation key={threadId ?? "new"} threadId={threadId} onThread={id => id !== threadId && open(id)} />
      </div>
      <div className="flex items-center gap-2 pt-2 text-sm font-semibold text-ink">
        <Database className="size-4 text-muted" aria-hidden />
        Helen’s index
      </div>
      <IndexCard />
    </AdminShell>
  );
}
