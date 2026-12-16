"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { Lock, LockOpen, RefreshCw, XCircle } from "lucide-react";
import { ActionDialog, Badge, Button, Card, CardHeader, DataTable, ErrorState, errorMessage, formatDateTime, formatRelative, humanise, KeyValue, Notice, PageHeader, RefreshFailed, Skeleton } from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import { useAdminCardQuery, useCardActionMutation, useCheckAdminCardMutation, useCheckCardMovementMutation } from "@bitocard/api-client/admin";
import { CardState, issuerName } from "@/components/cards";
import { usd } from "@/components/tremendous";

const movementLabel = { fund: "Load", unload: "Moved to a wallet", termination_refund: "Returned on closing" } as const;

/** One virtual card: its holder, balance, loads and unloads, spending, ledger entries, reveals and what admins did. */
export default function CardPage() {
  const params = useParams<{ id: string }>();
  const admin = useAdmin();
  const query = useAdminCardQuery(params.id);
  const [check, checking] = useCheckAdminCardMutation();
  const [act] = useCardActionMutation();
  const [checkMovement, movementCheck] = useCheckCardMovementMutation();
  const [dialog, setDialog] = useState<"freeze" | "unfreeze" | "terminate" | null>(null);
  const [checked, setChecked] = useState<string | null>(null);
  const detail = query.data;
  const card = detail?.card;

  const runCheck = async () => {
    if (!card) return;
    setChecked(null);
    const result = await check(card.id).unwrap();
    const parts = [
      result.status_before !== result.status ? `now ${humanise(result.status)}` : "no change of state",
      result.transactions_posted ? `${result.transactions_posted} transactions posted` : null,
      result.movements_settled ? `${result.movements_settled} loads settled` : null,
      result.balance_returned ? `${usd(result.balance_returned)} returned to the wallet` : null,
    ].filter(Boolean);
    setChecked(`Checked with the issuer: ${parts.join(", ")}.`);
  };

  return (
    <AdminShell section="orders" current="/orders/cards" crumbs={[{ label: "Orders", href: "/orders" }, { label: "Virtual cards", href: "/orders/cards" }, { label: card ? `•••• ${card.last4 ?? "----"}` : "Card" }]}>
      {!detail && query.error ? (
        <ErrorState message={errorMessage(query.error)} onRetry={query.refetch} />
      ) : !detail || !card ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          <PageHeader
            title={`${card.brand === "mastercard" ? "Mastercard" : "Visa"} •••• ${card.last4 ?? "----"}`}
            description={`${card.holder.customer?.name ?? card.holder.customer_reference ?? "API customer"} · ${card.store?.name ?? card.reseller.name} · ${issuerName(card.issuer)}${card.mode === "test" ? " · Sandbox" : ""}`}
            actions={
              <div className="flex flex-wrap gap-2">
                {can(admin, "finance", "operations") ? (
                  <Button variant="secondary" loading={checking.isLoading} onClick={() => runCheck().catch(() => undefined)}>
                    <RefreshCw className="size-4" aria-hidden /> Check with issuer
                  </Button>
                ) : null}
                {detail.can.freeze && can(admin, "operations") ? (
                  <Button variant="secondary" onClick={() => setDialog("freeze")}>
                    <Lock className="size-4" aria-hidden /> Freeze
                  </Button>
                ) : null}
                {detail.can.unfreeze && can(admin, "operations") ? (
                  <Button variant="secondary" onClick={() => setDialog("unfreeze")}>
                    <LockOpen className="size-4" aria-hidden /> Unfreeze
                  </Button>
                ) : null}
                {detail.can.terminate && can(admin, "operations") ? (
                  <Button variant="danger" onClick={() => setDialog("terminate")}>
                    <XCircle className="size-4" aria-hidden /> Close card
                  </Button>
                ) : null}
              </div>
            }
          />
          {query.error ? <RefreshFailed message={errorMessage(query.error)} onRetry={query.refetch} /> : null}
          {checking.error ? <Notice tone="red">{errorMessage(checking.error)}</Notice> : null}
          {movementCheck.error ? <Notice tone="red">{errorMessage(movementCheck.error)}</Notice> : null}
          {checked ? <Notice tone="green">{checked}</Notice> : null}
          {card.frozen_by === "bitocard" ? <Notice tone="red">BitoCard froze this card: its holder cannot unfreeze it until operations do.</Notice> : null}
          {card.status_reason ? <Notice tone="amber">{card.status_reason}</Notice> : null}

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader title="Card" actions={<CardState card={card} />} />
              <div className="p-5 sm:p-6">
                <KeyValue
                  items={[
                    { label: "Balance", value: usd(card.balance) },
                    { label: "Held for payments", value: usd(card.pending) },
                    { label: "Being loaded", value: usd(card.loading) },
                    { label: "Expires", value: card.exp_month && card.exp_year ? `${String(card.exp_month).padStart(2, "0")}/${card.exp_year}` : "—" },
                    { label: "Name on the app", value: card.label ?? "—" },
                    { label: "Reference", value: <span className="font-mono">{card.reference}</span> },
                    { label: "Issuer's card", value: card.issuer_card_id ? <span className="font-mono">{card.issuer_card_id}</span> : "Not yet" },
                    { label: "Declines in a row", value: String(card.decline_count) },
                    { label: "Made", value: formatDateTime(card.created_at) },
                    { label: "Closed", value: card.terminated_at ? formatDateTime(card.terminated_at) : "Open" },
                  ]}
                />
              </div>
            </Card>
            <Card>
              <CardHeader title="Holder" />
              <div className="space-y-2 p-5 text-sm sm:p-6">
                {card.holder.customer ? (
                  <>
                    <AppLink href={`/storefront/customers/${card.holder.customer.id}`} className="font-semibold hover:underline">
                      {card.holder.customer.name}
                    </AppLink>
                    <p className="text-muted">{card.holder.customer.email}</p>
                    {card.holder.customer.phone ? <p className="text-muted">{card.holder.customer.phone}</p> : null}
                  </>
                ) : (
                  <p className="font-semibold">{card.holder.customer_reference ?? "API customer"}</p>
                )}
                <p className="text-muted">{`Cardholder ${card.holder.status} · ${card.holder.reference}`}</p>
                <p className="text-muted">
                  {card.store ? `${card.store.name} (${card.store.subdomain})` : "Through the API"} ·{" "}
                  {card.reseller.house ? (
                    "BitoCard's own store"
                  ) : (
                    <AppLink href={`/resellers/${card.reseller.id}`} className="hover:underline">
                      {card.reseller.name}
                    </AppLink>
                  )}
                </p>
                <p className="text-muted">{`Details shown ${detail.reveals.total} times, ${detail.reveals.last_24_hours} in the last day`}</p>
              </div>
            </Card>
          </div>

          <Card>
            <CardHeader title="Loads and unloads" description="Money moved between the holder's wallets and the card. An unclear one is checked with the issuer by its reference." />
            <DataTable
              searchable={false}
              caption="Card loads and unloads"
              rows={detail.movements}
              rowKey={row => row.id}
              empty="No money moved yet."
              columns={[
                {
                  key: "kind",
                  header: "What",
                  cell: row => (
                    <div className="space-y-0.5">
                      <p className="font-semibold">{`${movementLabel[row.kind]} ${usd(row.amount)}`}</p>
                      <p className="font-mono text-xs text-muted">{row.reference}</p>
                    </div>
                  ),
                },
                { key: "wallet", header: "Wallet", hideOnMobile: true, cell: row => `${row.wallet.currency} ${(row.wallet.amount / 100).toFixed(2)}${row.fee ? ` · fee ${usd(row.fee)}` : ""}` },
                {
                  key: "status",
                  header: "State",
                  cell: row => (
                    <div className="space-y-0.5">
                      <Badge tone={row.status === "succeeded" ? "green" : row.status === "failed" ? "grey" : "amber"}>{humanise(row.raw_status)}</Badge>
                      {row.failure_reason || row.last_error ? <p className="text-xs text-muted">{row.failure_reason ?? row.last_error}</p> : null}
                    </div>
                  ),
                },
                { key: "when", header: "When", hideOnMobile: true, cell: row => <span className="text-sm text-muted">{formatRelative(row.created_at)}</span> },
                {
                  key: "check",
                  header: "",
                  align: "right",
                  cell: row =>
                    row.can_check && can(admin, "finance", "operations") ? (
                      <Button size="sm" variant="secondary" loading={movementCheck.isLoading && movementCheck.originalArgs === row.id} onClick={() => checkMovement(row.id)}>
                        Check
                      </Button>
                    ) : null,
                },
              ]}
            />
          </Card>

          <Card>
            <CardHeader title="Spending" description="As the issuer reported it: holds, settlements, reversals, refunds, fees and declines." />
            <DataTable
              caption="Card transactions"
              rows={detail.transactions}
              rowKey={row => row.id}
              empty="Nothing spent yet."
              columns={[
                {
                  key: "merchant",
                  header: "Where",
                  cell: row => (
                    <div className="space-y-0.5">
                      <p className="font-semibold">{row.merchant.name ?? humanise(row.kind)}</p>
                      <p className="text-xs text-muted">{[humanise(row.kind), row.merchant.country, row.mcc ? `MCC ${row.mcc}` : null].filter(Boolean).join(" · ")}</p>
                    </div>
                  ),
                },
                { key: "amount", header: "Amount", cell: row => `${usd(row.amount)}${row.merchant.currency && row.merchant.currency !== "USD" && row.merchant.amount !== null ? ` (${row.merchant.currency} ${(row.merchant.amount / 100).toFixed(2)})` : ""}` },
                { key: "status", header: "State", cell: row => <span className="text-sm">{row.decline_reason ? `Declined: ${row.decline_reason}` : humanise(row.status)}</span> },
                { key: "when", header: "When", hideOnMobile: true, cell: row => <span className="text-sm text-muted">{formatDateTime(row.created_at)}</span> },
              ]}
            />
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Ledger entries" />
              <ul className="divide-y divide-line px-5 pb-5 sm:px-6">
                {detail.ledger.length ? (
                  detail.ledger.map(entry => (
                    <li key={entry.id} className="py-3 text-sm">
                      <p className="font-semibold">{entry.description}</p>
                      <p className="font-mono text-xs text-muted">{entry.reference}</p>
                      <p className="text-xs text-muted">{formatDateTime(entry.created_at)}</p>
                    </li>
                  ))
                ) : (
                  <li className="py-3 text-sm text-muted">No entries yet.</li>
                )}
              </ul>
            </Card>
            <Card>
              <CardHeader title="What admins did" />
              <ul className="divide-y divide-line px-5 pb-5 sm:px-6">
                {detail.activity.length ? (
                  detail.activity.map(item => (
                    <li key={item.id} className="py-3 text-sm">
                      <p className="font-semibold">{humanise(item.action.replace("card.", ""))}</p>
                      <p className="text-xs text-muted">{`${item.actor?.name ?? "BitoCard"} · ${formatDateTime(item.created_at)}`}</p>
                    </li>
                  ))
                ) : (
                  <li className="py-3 text-sm text-muted">Nothing yet.</li>
                )}
              </ul>
            </Card>
          </div>

          <ActionDialog
            open={dialog === "freeze"}
            onClose={() => setDialog(null)}
            title="Freeze this card"
            description="The issuer stops every payment on it. Its holder is told and cannot unfreeze it; only operations can."
            confirmLabel="Freeze"
            onConfirm={reason => act({ id: card.id, action: "freeze", reason }).unwrap()}
          />
          <ActionDialog
            open={dialog === "unfreeze"}
            onClose={() => setDialog(null)}
            title="Unfreeze this card"
            description="Payments work again. Say why it is safe to."
            confirmLabel="Unfreeze"
            onConfirm={reason => act({ id: card.id, action: "unfreeze", reason }).unwrap()}
          />
          <ActionDialog
            open={dialog === "terminate"}
            onClose={() => setDialog(null)}
            title="Close this card for good"
            description={`The issuer closes it and its balance (${usd(card.balance)}) goes back to the holder's US dollar wallet once the issuer has returned it. This cannot be undone.`}
            confirmLabel="Close card"
            tone="danger"
            onConfirm={reason => act({ id: card.id, action: "terminate", reason }).unwrap()}
          />
        </>
      )}
    </AdminShell>
  );
}
