"use client";

import { useState } from "react";
import { Clock, Landmark, LockOpen, Play, Sparkles, Trash2, UserX } from "lucide-react";
import { ActionDialog, Badge, Button, Card, errorMessage, FilterSelect, formatMoney, formatRelative, Notice, PageHeader, Skeleton, Tabs, type Tone } from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  type HelenSuspect,
  type HelenSuspectStatus,
  useHelenSuspectsQuery,
  useMarkSuspectForDeletionMutation,
  useRunHelenWatchMutation,
  useUnblockSuspectMutation,
} from "@bitocard/api-client/admin";

const verdictTone: Record<string, Tone> = { fraud: "red", suspicious: "amber", watch: "blue", clear: "green" };
const verdictLabel: Record<string, string> = { fraud: "Likely fraud", suspicious: "Suspicious", watch: "Keep an eye on", clear: "Looks genuine" };
const actionLabel: Record<string, string> = { blocked: "Blocked by Helen", deletion: "Deleting" };
type Decision = "unblock" | "delete";

function scoreTone(score: number | null | undefined): Tone {
  if (score === null || score === undefined) return "grey";
  return score >= 80 ? "red" : score >= 60 ? "amber" : score >= 30 ? "blue" : "green";
}

function SuspectCard({ suspect, editable, onAct }: { suspect: HelenSuspect; editable: boolean; onAct: (decision: Decision) => void }) {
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
              {suspect.action ? <Badge tone="red">{actionLabel[suspect.action]}</Badge> : null}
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
        {suspect.fraud ? (
          <p className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
            <Landmark className="size-4 shrink-0" aria-hidden />
            <span>{suspect.fraud}.</span>
            {suspect.withheld.length ? (
              <span>
                {`${suspect.withheld.some(item => !item.returned) ? "Moved to the fraud reserve" : "Given back"}: ${suspect.withheld.map(item => formatMoney(item.amount, item.currency) + (item.mode === "test" ? " (sandbox)" : "")).join(", ")}`}
              </span>
            ) : null}
            <AppLink href="/helen/reserve" className="font-semibold underline">
              Fraud reserve
            </AppLink>
          </p>
        ) : null}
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
          {editable && suspect.action && account?.status !== "deleted" ? (
            <div className="ml-auto flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon={<LockOpen className="size-4" aria-hidden />} onClick={() => onAct("unblock")}>
                {suspect.action === "deletion" ? "Unblock and keep" : "Unblock"}
              </Button>
              {suspect.action === "blocked" ? (
                <Button size="sm" variant="danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => onAct("delete")}>
                  Mark for deletion
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>
    </li>
  );
}

/**
 * Helen > Suspicious accounts: the accounts Helen blocked, each with the rules' signals and her own reading (score,
 * verdict, reasons). Operations review them and unblock each one or mark it for deletion in 24 hours (the person emailed).
 */
export default function SuspectsPage() {
  const admin = useAdmin();
  const editable = can(admin, "operations");
  const [status, setStatus] = useState<HelenSuspectStatus>("open");
  const [kind, setKind] = useState<"all" | "customer" | "reseller">("all");
  const list = useHelenSuspectsQuery({ status, ...(kind === "all" ? {} : { kind }) });
  const [markForDeletion] = useMarkSuspectForDeletionMutation();
  const [unblock] = useUnblockSuspectMutation();
  const [run, runState] = useRunHelenWatchMutation();
  const [pending, setPending] = useState<{ suspect: HelenSuspect; decision: Decision } | null>(null);
  const counts = list.data?.counts;
  const name = pending?.suspect.account?.name ?? "this account";

  return (
    <AdminShell section="helen" current="/helen/suspects" crumbs={[{ label: "Helen", href: "/helen" }, { label: "Suspicious accounts" }]}>
      <PageHeader
        title="Suspicious accounts"
        description="Every hour Helen scores customers and resellers on what BitoCard records (numbers topped up by many accounts, irregular names, generated addresses, failed human checks, chargebacks and more), reads the riskiest herself, and blocks those she finds at once, telling them. Review her reasons, then unblock each one or mark it for deletion."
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
            { value: "open", label: "Blocked, to review", count: counts?.open },
            { value: "watching", label: "Watching", count: counts?.watching },
            { value: "actioned", label: "Deleting", count: counts?.actioned },
            { value: "dismissed", label: "Unblocked", count: counts?.dismissed },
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
          <p className="text-sm text-muted">{status === "open" ? "Nothing to review. Accounts Helen blocks appear here." : "None."}</p>
        </Card>
      ) : null}
      <ul className="space-y-3">
        {list.data?.data.map(suspect => (
          <SuspectCard key={suspect.id} suspect={suspect} editable={editable} onAct={decision => setPending({ suspect, decision })} />
        ))}
      </ul>
      {pending ? (
        <ActionDialog
          open
          onClose={() => setPending(null)}
          title={pending.decision === "unblock" ? `Unblock ${name}?` : `Delete ${name} in 24 hours?`}
          description={
            pending.decision === "unblock"
              ? `The account opens again, its address and numbers are freed and any deletion is cancelled.${pending.suspect.withheld.some(item => !item.returned) ? " The money Helen moved to the fraud reserve goes back to its wallets." : ""} They are emailed that it is unblocked. Helen blocks it again only if it looks worse than now.`
              : "It stays blocked and is deleted in 24 hours: personal details removed, orders and the ledger kept. It waits while money or open orders remain. They are emailed with the time. You can still unblock it until then."
          }
          confirmLabel={pending.decision === "unblock" ? "Unblock" : "Mark for deletion"}
          tone={pending.decision === "unblock" ? "primary" : "danger"}
          onConfirm={async reason => {
            const id = pending.suspect.id;
            if (pending.decision === "unblock") await unblock({ id, reason }).unwrap();
            else await markForDeletion({ id, reason }).unwrap();
          }}
        />
      ) : null}
    </AdminShell>
  );
}
