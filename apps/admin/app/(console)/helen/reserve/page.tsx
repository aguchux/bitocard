"use client";

import { useState } from "react";
import { Landmark, ShieldAlert } from "lucide-react";
import { Badge, Card, CardHeader, DataTable, Dialog, errorMessage, FilterSelect, formatMoney, formatRelative, Notice, PageHeader, Skeleton, StatCard, type Column } from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import { type FraudReserveCredit, useFraudReserveCreditQuery, useFraudReserveQuery } from "@bitocard/api-client/admin";

const kindLabel: Record<string, string> = {
  customer_wallet: "Wallet",
  customer_wallet_held: "Wallet (on hold)",
  customer_withdrawable: "Withdrawable",
  spin_rewards: "Spin rewards",
  reseller_funding: "Topped-up funds",
  reseller_funding_held: "Topped-up funds (on hold)",
  reseller_earnings: "Earnings",
  reseller_earnings_held: "Earnings (in payout hold)",
};

function CreditDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const credit = useFraudReserveCreditQuery(id);
  return (
    <Dialog open onClose={onClose} title="Account details when the money was taken" size="full">
      {credit.error ? <Notice tone="red">{errorMessage(credit.error)}</Notice> : null}
      {!credit.data ? <Skeleton className="h-64 w-full" /> : <pre className="max-h-[70vh] overflow-auto rounded-xl bg-slate-50 p-4 text-xs text-ink">{JSON.stringify(credit.data.metadata ?? {}, null, 2)}</pre>}
    </Dialog>
  );
}

/**
 * Helen > Fraud reserve: BitoCard's reserve of money Helen took from accounts she flagged for fraud (or linked to
 * fraud) before deleting them, and the log of every move with the email, name and a snapshot of the account.
 */
export default function FraudReservePage() {
  const admin = useAdmin();
  const allowed = can(admin, "operations", "finance");
  const [mode, setMode] = useState<"live" | "test">("live");
  const [q, setSearch] = useState("");
  const reserve = useFraudReserveQuery({ mode, ...(q ? { q } : {}) }, { skip: !allowed });
  const [open, setOpen] = useState<string | null>(null);

  const columns: Array<Column<FraudReserveCredit>> = [
    {
      key: "account",
      header: "Account",
      cell: row => (
        <div className="min-w-0">
          <AppLink href={row.link} className="font-semibold text-ink hover:underline">
            {row.account_name}
          </AppLink>
          <p className="truncate text-xs text-muted">{`${row.email} · ${row.kind === "customer" ? "Customer" : "Reseller"}`}</p>
        </div>
      ),
    },
    {
      key: "amount",
      header: "Taken",
      align: "right",
      cell: row => (
        <div>
          <p className="font-semibold text-ink">{formatMoney(row.amount, row.currency)}</p>
          <p className="text-xs text-muted">{row.sources.map(item => `${kindLabel[item.kind] ?? item.kind} ${formatMoney(item.amount, row.currency)}`).join(" · ")}</p>
        </div>
      ),
    },
    { key: "reason", header: "Why", hideOnMobile: true, cell: row => <span className="text-sm">{row.reason}</span> },
    {
      key: "status",
      header: "Status",
      cell: row =>
        row.returned_at ? (
          <Badge tone="green">{`Given back ${formatRelative(row.returned_at)}`}</Badge>
        ) : (
          <Badge tone="red">{`Held since ${formatRelative(row.created_at)}`}</Badge>
        ),
    },
    {
      key: "details",
      header: "",
      align: "right",
      cell: row => (
        <button type="button" className="text-sm font-semibold text-brand-600 hover:underline" onClick={() => setOpen(row.id)}>
          Details
        </button>
      ),
    },
  ];

  return (
    <AdminShell section="helen" current="/helen/reserve" crumbs={[{ label: "Helen", href: "/helen" }, { label: "Fraud reserve" }]}>
      <PageHeader
        title="Fraud reserve"
        description="When Helen flags an account for fraud (her verdict, or a link to fraud already found) and it holds money, she blocks it, moves its money here and deletes it at the next deletion run. Every move is logged with the email, name and the account's details. Unblocking the account on Suspicious accounts gives its money back."
        actions={
          <FilterSelect
            id="reserve-mode"
            label="Mode"
            value={mode}
            onChange={value => setMode(value as "live" | "test")}
            options={[
              { value: "live", label: "Live" },
              { value: "test", label: "Sandbox" },
            ]}
          />
        }
      />
      {!allowed ? <Notice tone="amber">Only operations and finance can see the fraud reserve: its log names people.</Notice> : null}
      {reserve.error && !reserve.data ? <Notice tone="red">{errorMessage(reserve.error)}</Notice> : null}
      {allowed ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {reserve.data && !reserve.data.balances.length ? <StatCard label="Held in the reserve" value="Nothing yet" icon={<Landmark />} tone="blue" /> : null}
          {(reserve.data?.balances ?? []).map(item => (
            <StatCard key={item.currency} label={`Held in ${item.currency}`} value={formatMoney(item.balance, item.currency)} icon={<Landmark />} tone="blue" />
          ))}
          {!reserve.data && reserve.isLoading ? <StatCard label="Held in the reserve" value="" icon={<Landmark />} loading /> : null}
        </div>
      ) : null}
      {allowed ? (
        <Card>
          <CardHeader title="Credit log" description="Newest first. Search by email, name or reference." />
          <DataTable
            columns={columns}
            rows={reserve.data?.data}
            rowKey={row => row.id}
            loading={!reserve.data && reserve.isLoading}
            onSearch={setSearch}
            searchPlaceholder="Email, name or reference"
            empty="No money has been moved to the fraud reserve."
          />
        </Card>
      ) : (
        <Card className="grid place-items-center gap-2 p-10 text-center">
          <ShieldAlert className="size-8 text-muted" aria-hidden />
        </Card>
      )}
      {open ? <CreditDetails id={open} onClose={() => setOpen(null)} /> : null}
    </AdminShell>
  );
}
