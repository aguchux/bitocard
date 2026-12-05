"use client";

import { useState } from "react";
import { Ban, Clock, Play, ShieldOff, Sparkles, Trash2, Undo2, UserX } from "lucide-react";
import { ActionDialog, Badge, Button, Card, errorMessage, FilterSelect, formatRelative, Notice, PageHeader, Skeleton, Tabs, type Tone } from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  type HelenSuspect,
  type HelenSuspectAction,
  type HelenSuspectStatus,
  useActOnSuspectMutation,
  useDismissSuspectMutation,
  useHelenSuspectsQuery,
  useRestoreSuspectMutation,
  useRunHelenWatchMutation,
} from "@bitocard/api-client/admin";

const verdictTone: Record<string, Tone> = { fraud: "red", suspicious: "amber", watch: "blue", clear: "green" };
const verdictLabel: Record<string, string> = { fraud: "Likely fraud", suspicious: "Suspicious", watch: "Keep an eye on", clear: "Looks genuine" };
const actionLabel: Record<string, string> = { suspended: "Suspended", blocked: "Blocked", deletion: "Deleting" };

const actions: Record<HelenSuspectAction, { label: string; title: (name: string) => string; description: string; tone: "primary" | "danger" }> = {
  suspend: {
    label: "Suspend",
    title: name => `Suspend ${name}?`,
    description: "They are signed out and cannot sign in, buy or sell until you undo it. They are emailed that the account is suspended (never why).",
    tone: "primary",
  },
  block: {
    label: "Block",
    title: name => `Block ${name}?`,
    description: "Suspended, and their email address can never sign up or sign in again, nor their mobile numbers be topped up. They are emailed that the account is blocked.",
    tone: "danger",
  },
  delete: {
    label: "Delete in 24 hours",
    title: name => `Delete ${name} in 24 hours?`,
    description: "Blocked now, and deleted in 24 hours: personal details removed, orders and the ledger kept. It waits while money or open orders remain. They are emailed with the time. You can undo it until then.",
    tone: "danger",
  },
};

function scoreTone(score: number | null | undefined): Tone {
  if (score === null || score === undefined) return "grey";
  return score >= 80 ? "red" : score >= 60 ? "amber" : score >= 30 ? "blue" : "green";
}

function SuspectCard({ suspect, editable, onAct }: { suspect: HelenSuspect; editable: boolean; onAct: (action: HelenSuspectAction | "dismiss" | "restore") => void }) {
  const account = suspect.account;
  const name = account?.name ?? "Account";
  const ask = `Why does ${suspect.kind === "customer" ? "customer" : "reseller"} ${account?.email ?? suspect.subject_id} look suspicious? Look up the account and tell me what you find.`;
  return (
    <li>
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-ink">{name}</p>
              <Badge tone="grey" dot={false}>
                {suspect.kind === "customer" ? "Customer" : "Reseller"}
              </Badge>
              {suspect.action ? <Badge tone={suspect.action === "suspended" ? "amber" : "red"}>{actionLabel[suspect.action]}</Badge> : null}
            </div>
            <p className="truncate text-sm text-muted">
              {account?.email ?? "No email"}
              {account?.store ? ` · ${account.store.house ? "bitocard.com" : account.store.name}` : ""}
              {account?.country ? ` · ${account.country}` : ""}
              {account ? ` · joined ${formatRelative(account.joined_at)}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {suspect.ai ? (
              <Badge tone={verdictTone[suspect.ai.verdict ?? ""] ?? scoreTone(suspect.ai.score)} dot={false}>
                {`Helen ${suspect.ai.score}/100 · ${verdictLabel[suspect.ai.verdict ?? ""] ?? suspect.ai.verdict}`}
              </Badge>
            ) : (
              <Badge tone="grey" dot={false}>
                Helen has not read it yet
              </Badge>
            )}
            <Badge tone={scoreTone(suspect.score * 10)} dot={false}>{`Rules ${suspect.score}`}</Badge>
          </div>
        </div>
        {suspect.ai?.reason ? (
          <p className="mt-3 flex gap-2 rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-900">
            <Sparkles className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{suspect.ai.reason}</span>
          </p>
        ) : null}
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="What Helen noticed">
          {suspect.signals.map(signal => (
            <li key={signal.code} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-ink">
              {signal.label}
              {signal.count > 1 ? ` ×${signal.count}` : ""}
            </li>
          ))}
        </ul>
        {account?.deletes_at ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-red-700">
            <Clock className="size-4" aria-hidden />
            {account.deletion_kept ? "Deletion waiting: money or open orders remain" : `Deleted ${formatRelative(account.deletes_at)}`}
          </p>
        ) : null}
        {suspect.note ? <p className="mt-2 text-xs text-muted">{`Note: ${suspect.note}`}</p> : null}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {account ? (
            <AppLink href={account.link} className="text-sm font-semibold text-brand-600 hover:underline">
              Open account
            </AppLink>
          ) : null}
          <AppLink href={`/helen?ask=${encodeURIComponent(ask)}`} className="text-sm font-semibold text-violet-700 hover:underline">
            Ask Helen about this
          </AppLink>
          {editable ? (
            <div className="ml-auto flex flex-wrap gap-2">
              {suspect.status === "actioned" ? (
                <>
                  {suspect.action === "suspended" ? (
                    <Button size="sm" variant="secondary" icon={<Ban className="size-4" aria-hidden />} onClick={() => onAct("block")}>
                      Block
                    </Button>
                  ) : null}
                  {suspect.action !== "deletion" ? (
                    <Button size="sm" variant="danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => onAct("delete")}>
                      Delete in 24 hours
                    </Button>
                  ) : null}
                  {account?.status !== "deleted" ? (
                    <Button size="sm" variant="ghost" icon={<Undo2 className="size-4" aria-hidden />} onClick={() => onAct("restore")}>
                      Undo
                    </Button>
                  ) : null}
                </>
              ) : (
                <>
                  {suspect.status !== "dismissed" ? (
                    <Button size="sm" variant="ghost" onClick={() => onAct("dismiss")}>
                      Dismiss
                    </Button>
                  ) : null}
                  <Button size="sm" variant="secondary" icon={<ShieldOff className="size-4" aria-hidden />} onClick={() => onAct("suspend")}>
                    Suspend
                  </Button>
                  <Button size="sm" variant="secondary" icon={<Ban className="size-4" aria-hidden />} onClick={() => onAct("block")}>
                    Block
                  </Button>
                  <Button size="sm" variant="danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => onAct("delete")}>
                    Delete in 24 hours
                  </Button>
                </>
              )}
            </div>
          ) : null}
        </div>
      </Card>
    </li>
  );
}

/**
 * Helen > Suspicious accounts: what Helen's watch found, each account with the rules' signals and her own reading
 * (score, verdict, reasons). Operations suspend, block or delete in 24 hours (the person emailed), dismiss, or undo.
 */
export default function SuspectsPage() {
  const admin = useAdmin();
  const editable = can(admin, "operations");
  const [status, setStatus] = useState<HelenSuspectStatus>("open");
  const [kind, setKind] = useState<"all" | "customer" | "reseller">("all");
  const list = useHelenSuspectsQuery({ status, ...(kind === "all" ? {} : { kind }) });
  const [act] = useActOnSuspectMutation();
  const [dismiss] = useDismissSuspectMutation();
  const [restore] = useRestoreSuspectMutation();
  const [run, runState] = useRunHelenWatchMutation();
  const [pending, setPending] = useState<{ suspect: HelenSuspect; action: HelenSuspectAction | "dismiss" | "restore" } | null>(null);
  const counts = list.data?.counts;
  const name = pending?.suspect.account?.name ?? "this account";

  return (
    <AdminShell section="helen" current="/helen/suspects" crumbs={[{ label: "Helen", href: "/helen" }, { label: "Suspicious accounts" }]}>
      <PageHeader
        title="Suspicious accounts"
        description="Every hour Helen scores customers and resellers on what BitoCard records (numbers topped up by many accounts, irregular names, generated addresses, failed human checks, chargebacks and more), then reads the riskiest herself. Nothing happens to an account until you act."
        actions={
          editable ? (
            <Button variant="secondary" icon={<Play className="size-4" aria-hidden />} loading={runState.isLoading} onClick={() => void run()}>
              Run the watch now
            </Button>
          ) : null
        }
      />
      {runState.error ? <Notice tone="red">{errorMessage(runState.error)}</Notice> : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs
          label="Suspicious accounts"
          value={status}
          onChange={setStatus}
          items={[
            { value: "open", label: "To act on", count: counts?.open },
            { value: "watching", label: "Watching", count: counts?.watching },
            { value: "actioned", label: "Acted on", count: counts?.actioned },
            { value: "dismissed", label: "Dismissed", count: counts?.dismissed },
          ]}
        />
        <FilterSelect
          id="suspect-kind"
          label="Accounts"
          value={kind}
          onChange={value => setKind(value as typeof kind)}
          options={[
            { value: "all", label: "Everyone" },
            { value: "customer", label: "Customers" },
            { value: "reseller", label: "Resellers" },
          ]}
        />
      </div>
      {list.error && !list.data ? <Notice tone="red">{errorMessage(list.error)}</Notice> : null}
      {!list.data && list.isLoading ? <Skeleton className="h-48 w-full" /> : null}
      {list.data && !list.data.data.length ? (
        <Card className="grid place-items-center gap-2 p-10 text-center">
          <UserX className="size-8 text-muted" aria-hidden />
          <p className="text-sm text-muted">{status === "open" ? "Nothing to act on. Helen will list accounts here when she finds them." : "None."}</p>
        </Card>
      ) : null}
      <ul className="space-y-3">
        {list.data?.data.map(suspect => (
          <SuspectCard key={suspect.id} suspect={suspect} editable={editable} onAct={action => setPending({ suspect, action })} />
        ))}
      </ul>
      {pending ? (
        <ActionDialog
          open
          onClose={() => setPending(null)}
          title={pending.action === "dismiss" ? `Dismiss ${name}?` : pending.action === "restore" ? `Undo what was done to ${name}?` : actions[pending.action].title(name)}
          description={
            pending.action === "dismiss"
              ? "It leaves the list, and comes back only if Helen or the rules score it higher than now."
              : pending.action === "restore"
                ? "The account opens again, its address and numbers are freed and any deletion is cancelled. They are emailed that it is open again."
                : actions[pending.action].description
          }
          confirmLabel={pending.action === "dismiss" ? "Dismiss" : pending.action === "restore" ? "Undo" : actions[pending.action].label}
          tone={pending.action === "dismiss" || pending.action === "restore" ? "primary" : actions[pending.action].tone}
          requireReason={pending.action !== "dismiss"}
          onConfirm={async reason => {
            const id = pending.suspect.id;
            if (pending.action === "dismiss") await dismiss({ id, ...(reason ? { note: reason } : {}) }).unwrap();
            else if (pending.action === "restore") await restore({ id, reason }).unwrap();
            else await act({ id, action: pending.action, reason }).unwrap();
          }}
        />
      ) : null}
    </AdminShell>
  );
}
