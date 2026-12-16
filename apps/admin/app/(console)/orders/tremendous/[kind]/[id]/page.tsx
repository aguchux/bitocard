"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { MailCheck, RefreshCw, Undo2 } from "lucide-react";
import { ActionDialog, Button, Card, CardHeader, ErrorState, errorMessage, formatDateTime, formatMoney, formatRelative, humanise, KeyValue, Notice, PageHeader, RefreshFailed, Skeleton } from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import { type TremendousHolder, useCancelTremendousRewardMutation, useCheckTremendousPayoutMutation, useResendTremendousRewardMutation, useTremendousPayoutQuery } from "@bitocard/api-client/admin";
import { TremendousState } from "@/components/tremendous";

const steps = (payout: { status: string; delivery_status: string | null; cancelled_at: string | null }) => [
  { label: "Set aside from the wallet", done: true },
  { label: "Order placed with Tremendous", done: payout.status !== "pending" },
  { label: "Paid by Tremendous", done: payout.status === "paid" || Boolean(payout.cancelled_at) },
  { label: payout.cancelled_at ? "Reward cancelled, money returned" : "Reward email delivered", done: payout.delivery_status === "SUCCEEDED" || Boolean(payout.cancelled_at) },
];

/** One Tremendous payout: where it stands, its Tremendous order and reward, the ledger entries, and what finance can do. */
export default function TremendousPayoutPage() {
  const params = useParams<{ kind: string; id: string }>();
  const kind = (params.kind === "reseller" ? "reseller" : "customer") as TremendousHolder;
  const admin = useAdmin();
  const query = useTremendousPayoutQuery({ kind, id: params.id });
  const [check, checking] = useCheckTremendousPayoutMutation();
  const [resend] = useResendTremendousRewardMutation();
  const [cancel] = useCancelTremendousRewardMutation();
  const [dialog, setDialog] = useState<"resend" | "cancel" | null>(null);
  const payout = query.data;

  return (
    <AdminShell section="orders" current="/orders/tremendous" crumbs={[{ label: "Orders", href: "/orders" }, { label: "Tremendous payouts", href: "/orders/tremendous" }, { label: payout?.reference ?? "Payout" }]}>
      {!payout && query.error ? (
        <ErrorState message={errorMessage(query.error)} onRetry={query.refetch} />
      ) : !payout ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          <PageHeader
            title={`${formatMoney(payout.amount, payout.currency)} to ${payout.holder.name}`}
            description={`${payout.kind === "customer" ? "Customer" : "Reseller"} withdrawal paid as a Tremendous reward to ${payout.sent_to}${payout.mode === "test" ? " · Sandbox" : ""}`}
            actions={
              <div className="flex flex-wrap gap-2">
                {payout.actions.check && can(admin, "finance", "operations") ? (
                  <Button variant="secondary" loading={checking.isLoading} onClick={() => check({ kind, id: payout.id })}>
                    <RefreshCw className="size-4" aria-hidden /> Check with Tremendous
                  </Button>
                ) : null}
                {payout.actions.resend && can(admin, "finance", "operations") ? (
                  <Button variant="secondary" onClick={() => setDialog("resend")}>
                    <MailCheck className="size-4" aria-hidden /> Resend email
                  </Button>
                ) : null}
                {payout.actions.cancel && can(admin, "finance") ? (
                  <Button variant="danger" onClick={() => setDialog("cancel")}>
                    <Undo2 className="size-4" aria-hidden /> Cancel and return
                  </Button>
                ) : null}
              </div>
            }
          />
          {query.error ? <RefreshFailed message={errorMessage(query.error)} onRetry={query.refetch} /> : null}
          {checking.error ? <Notice tone="red">{errorMessage(checking.error)}</Notice> : null}
          {payout.delivery_status === "FAILED" ? (
            <Notice tone="red">
              The reward email to {payout.sent_to} bounced. Resend it (Tremendous tries the same address), or cancel the reward to return the money to the {payout.kind === "customer" ? "customer's wallet" : "reseller's earnings"}. Tremendous refuses to cancel a reward already redeemed.
            </Notice>
          ) : null}
          {payout.unsettled ? <Notice tone="amber">No outcome after an hour. It may be waiting for approval in the Tremendous dashboard; the money stays set aside until Tremendous settles it.</Notice> : null}

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader title="Payout" actions={<TremendousState payout={payout} />} />
              <div className="p-5 sm:p-6">
                <KeyValue
                  items={[
                    { label: "Amount", value: formatMoney(payout.amount, payout.currency) },
                    { label: "Tremendous fee", value: formatMoney(payout.fee, payout.currency) },
                    { label: "Reference (external ID)", value: <span className="font-mono">{payout.reference}</span> },
                    { label: "Tremendous order", value: payout.order_id ? <span className="font-mono">{payout.order_id}</span> : "Not yet" },
                    { label: "Reward", value: payout.reward_id ? <span className="font-mono">{payout.reward_id}</span> : "Not yet" },
                    { label: "Email", value: payout.delivery_label ? `${payout.delivery_label}${payout.delivery_checked_at ? ` (read ${formatRelative(payout.delivery_checked_at)})` : ""}` : "—" },
                    { label: "Asked", value: formatDateTime(payout.created_at) },
                    { label: "Settled", value: payout.completed_at ? formatDateTime(payout.completed_at) : "Not yet" },
                    ...(payout.failure_reason ? [{ label: "Why it failed", value: payout.failure_reason }] : []),
                  ]}
                />
              </div>
            </Card>
            <Card>
              <CardHeader title={payout.kind === "customer" ? "Customer" : "Reseller"} />
              <div className="space-y-4 p-5 sm:p-6">
                <div className="text-sm">
                  <AppLink href={payout.kind === "customer" ? `/storefront/customers/${payout.holder.id}` : `/resellers/${payout.holder.id}`} className="font-semibold hover:underline">
                    {payout.holder.name}
                  </AppLink>
                  {payout.holder.email ? <p className="text-muted">{payout.holder.email}</p> : null}
                  {payout.holder.store ? <p className="text-muted">{payout.holder.store}</p> : null}
                  <p className="text-muted">{`Sent to ${payout.sent_to}`}</p>
                </div>
                <ol className="space-y-2">
                  {steps(payout).map(step => (
                    <li key={step.label} className="flex items-center gap-2 text-sm">
                      <span aria-hidden className={step.done ? "size-2.5 rounded-full bg-emerald-500" : "size-2.5 rounded-full bg-line"} />
                      <span className={step.done ? "text-ink" : "text-muted"}>{step.label}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Ledger entries" />
              <ul className="divide-y divide-line px-5 pb-5 sm:px-6">
                {payout.entries.map(entry => (
                  <li key={entry.id} className="py-3 text-sm">
                    <p className="font-semibold">{entry.description}</p>
                    <p className="font-mono text-xs text-muted">{entry.reference}</p>
                    <p className="text-xs text-muted">{formatDateTime(entry.created_at)}</p>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader title="What admins did" />
              <ul className="divide-y divide-line px-5 pb-5 sm:px-6">
                {payout.history.length ? (
                  payout.history.map(item => (
                    <li key={`${item.action}${item.created_at}`} className="py-3 text-sm">
                      <p className="font-semibold">{humanise(item.action.replace("tremendous.", ""))}</p>
                      <p className="text-xs text-muted">{formatDateTime(item.created_at)}</p>
                    </li>
                  ))
                ) : (
                  <li className="py-3 text-sm text-muted">Nothing yet.</li>
                )}
              </ul>
            </Card>
          </div>

          <ActionDialog
            open={dialog === "resend"}
            onClose={() => setDialog(null)}
            title="Resend the reward email"
            description={`Tremendous sends the reward to ${payout.sent_to} again. Say why (for example, the person fixed their mailbox).`}
            confirmLabel="Resend"
            onConfirm={reason => resend({ kind, id: payout.id, reason }).unwrap()}
          />
          <ActionDialog
            open={dialog === "cancel"}
            onClose={() => setDialog(null)}
            title="Cancel the reward and return the money"
            description={`Tremendous takes the reward back and ${formatMoney(payout.amount, payout.currency)} returns to the ${payout.kind === "customer" ? "customer's wallet, withdrawable again" : "reseller's earnings"}. This cannot be undone.`}
            confirmLabel="Cancel reward"
            tone="danger"
            onConfirm={reason => cancel({ kind, id: payout.id, reason }).unwrap()}
          />
        </>
      )}
    </AdminShell>
  );
}
