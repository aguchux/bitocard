"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trophy } from "lucide-react";
import { Badge, Button, Card, CardHeader, DataTable, errorMessage, formatDateTime, formatMoney, Input, PageHeader, Select, Tabs, useDebouncedValue, type Column } from "@bitocard/admin-ui";
import { AdminShell } from "@bitocard/admin-ui/shell";
import { type Mode, type WalletHolderType, type WalletLeaderboardRow, useWalletLeaderboardQuery } from "@bitocard/api-client/admin";

const pageSize = 50;

const medal = (rank: number) => (rank === 1 ? "bg-amber-400 text-white" : rank === 2 ? "bg-slate-300 text-slate-800" : rank === 3 ? "bg-orange-300 text-orange-950" : "bg-slate-100 text-slate-600");

/** Where an admin can open the holder: a reseller's page, or a bitocard.com customer's (a reseller's customers have none here). */
function holderHref(row: WalletLeaderboardRow) {
  if (row.holder.type === "reseller") return `/resellers/${row.holder.id}`;
  return row.holder.store ? null : `/storefront/customers/${row.holder.id}`;
}

const columns: Array<Column<WalletLeaderboardRow>> = [
  {
    key: "rank",
    header: "Rank",
    cell: row => <span className={`inline-flex size-8 items-center justify-center rounded-full text-xs font-bold tabular-nums ${medal(row.rank)}`}>{row.rank}</span>,
  },
  {
    key: "holder",
    header: "Holder",
    cell: row => (
      <div className="min-w-0">
        <p className="truncate font-semibold text-ink">{row.holder.name ?? "Unknown"}</p>
        <p className="truncate text-xs text-slate-500">
          {[row.holder.email, row.holder.country, row.holder.type === "customer" ? (row.holder.store ? `Customer of ${row.holder.store.name}` : "bitocard.com customer") : "Reseller"].filter(Boolean).join(" · ")}
        </p>
      </div>
    ),
  },
  {
    key: "type",
    header: "Type",
    hideOnMobile: true,
    cell: row => (
      <div className="flex flex-wrap gap-1">
        <Badge tone={row.holder.type === "reseller" ? "blue" : "grey"}>{row.holder.type === "reseller" ? "Reseller" : "Customer"}</Badge>
        {row.holder.test_account ? <Badge tone="amber">Test account</Badge> : null}
        {row.holder.status && row.holder.status !== "active" ? <Badge tone="red">{row.holder.status === "disabled" ? "Suspended" : row.holder.status[0].toUpperCase() + row.holder.status.slice(1)}</Badge> : null}
      </div>
    ),
  },
  { key: "available", header: "Available", align: "right", hideOnMobile: true, cell: row => formatMoney(row.available, row.currency) },
  { key: "on_hold", header: "On hold", align: "right", hideOnMobile: true, cell: row => (row.on_hold ? formatMoney(row.on_hold, row.currency) : "—") },
  { key: "reserved", header: "Reserved", align: "right", hideOnMobile: true, cell: row => (row.reserved ? formatMoney(row.reserved, row.currency) : "—") },
  { key: "rewards", header: "Rewards", align: "right", hideOnMobile: true, cell: row => (row.rewards ? formatMoney(row.rewards, row.currency) : "—") },
  {
    key: "total",
    header: "Total",
    align: "right",
    cell: row => (
      <div>
        <p className="font-semibold tabular-nums text-ink">{formatMoney(row.total, row.currency)}</p>
        <p className="text-xs tabular-nums text-slate-500">{(row.share_bps / 100).toFixed(2)}%</p>
      </div>
    ),
  },
];

/**
 * Reports > Wallet leaderboard: every customer and reseller ranked by what their wallets hold, top holder first, one
 * currency at a time (amounts in different currencies are never ranked together). BitoCard's own house accounts are
 * left out.
 */
export default function WalletLeaderboardPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("live");
  const [holder, setHolder] = useState<WalletHolderType | "all">("all");
  const [currency, setCurrency] = useState<string | undefined>();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim());
  // The page belongs to the filters it was chosen under: changing a filter starts again at the first page.
  const filters = JSON.stringify([mode, holder, currency ?? null, q]);
  const [paging, setPaging] = useState({ filters, page: 0 });
  const page = paging.filters === filters ? paging.page : 0;
  const setPage = (next: number) => setPaging({ filters, page: next });
  const board = useWalletLeaderboardQuery({ mode, holder, ...(currency ? { currency } : {}), ...(q ? { q } : {}), limit: pageSize, offset: page * pageSize });
  const data = board.data;
  const shown = data?.currencies.find(item => item.currency === data.currency);

  return (
    <AdminShell section="reports" current="/reports/wallets" crumbs={[{ label: "Reports", href: "/reports" }, { label: "Wallet leaderboard" }]}>
      <PageHeader title="Wallet leaderboard" description="Every customer's and reseller's wallets, from the biggest holder down, in each currency. Totals include money on hold, reserved for orders or payouts, and spin rewards." />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs
          label="Who"
          variant="pills"
          value={holder}
          onChange={setHolder}
          items={[
            { value: "all", label: "Everyone" },
            { value: "customer", label: "Customers" },
            { value: "reseller", label: "Resellers" },
          ]}
        />
        <Select value={mode} onChange={event => setMode(event.target.value as Mode)} className="w-auto" aria-label="Mode">
          <option value="live">Live</option>
          <option value="test">Sandbox</option>
        </Select>
      </div>

      {data?.currencies.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {data.currencies.map(item => {
            const active = item.currency === data.currency;
            return (
              <button
                key={item.currency}
                type="button"
                aria-pressed={active}
                onClick={() => setCurrency(item.currency)}
                className={`rounded-xl border p-4 text-left transition ${active ? "border-pink-500 bg-pink-50" : "border-slate-200 bg-white hover:border-slate-300"}`}
              >
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{item.currency}</p>
                <p className="mt-1 truncate text-lg font-bold tabular-nums text-ink">{formatMoney(item.total, item.currency, { compact: true })}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {item.holders} {item.holders === 1 ? "holder" : "holders"}
                  {item.currency !== "USD" && item.usd_cents ? ` · ≈ ${formatMoney(item.usd_cents, "USD", { compact: true })}` : ""}
                </p>
              </button>
            );
          })}
        </div>
      ) : null}

      <Card>
        <CardHeader
          title={data?.currency ? `Top holders in ${data.currency}` : "Top holders"}
          description={
            shown
              ? `${formatMoney(shown.total, shown.currency)} held by ${shown.customers} ${shown.customers === 1 ? "customer" : "customers"} and ${shown.resellers} ${shown.resellers === 1 ? "reseller" : "resellers"}.`
              : "Nobody holds anything here yet."
          }
          actions={<Trophy className="size-5 text-amber-500" aria-hidden />}
        />
        <div className="px-4 pb-3 sm:px-6">
          <Input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by name or email" aria-label="Search holders" />
        </div>
        <DataTable
          searchable={false}
          columns={columns}
          rows={data?.data}
          rowKey={row => `${row.holder.type}:${row.holder.id}`}
          loading={board.isLoading}
          error={board.error ? errorMessage(board.error) : null}
          onRetry={board.refetch}
          empty={q ? "Nobody matches that search." : "No wallet holds money in this currency."}
          onRowClick={row => {
            const href = holderHref(row);
            if (href) router.push(href);
          }}
        />
        {data && (page > 0 || data.has_more) ? (
          <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm sm:px-6">
            <span className="text-slate-500">
              {page * pageSize + 1}–{page * pageSize + data.data.length} of {data.matched}
            </span>
            <div className="flex gap-2">
              <Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button variant="secondary" disabled={!data.has_more} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      {data?.unconverted.length || data?.rates_as_of ? (
        <p className="text-xs text-slate-500">
          US dollar figures are rough, at reference rates{data.rates_as_of ? ` from ${formatDateTime(data.rates_as_of)}` : ""}.
          {data.unconverted.length ? ` No rate for ${data.unconverted.join(", ")}.` : ""}
        </p>
      ) : null}
    </AdminShell>
  );
}
