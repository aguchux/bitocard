"use client";

import { Suspense, useId, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowDownToLine, CheckCircle2, Clock, Gift, Landmark, MailX, RefreshCw } from "lucide-react";
import {
  Bars,
  Button,
  Card,
  CardHeader,
  DataTable,
  DateRangePicker,
  defaultDateRange,
  Dialog,
  errorMessage,
  FilterSelect,
  formatMoney,
  formatRelative,
  LineChart,
  Notice,
  PageHeader,
  SearchBox,
  StatCard,
  Tabs,
  useDebounced,
  type DateRange,
} from "@bitocard/admin-ui";
import { AdminShell, AppLink } from "@bitocard/admin-ui/shell";
import { usePrefetchQuery } from "@bitocard/api-client";
import { downloadTremendousReport, type TremendousListArgs, useTremendousOverviewQuery, useTremendousPayoutsQuery } from "@bitocard/api-client/admin";
import { TremendousState, units, usd } from "@/components/tremendous";

const views = [
  { value: "all", label: "All" },
  { value: "attention", label: "Needs action" },
  { value: "in_progress", label: "On its way" },
  { value: "delivered", label: "Delivered" },
  { value: "failed", label: "Failed" },
  { value: "cancelled", label: "Cancelled" },
] as const;
type View = (typeof views)[number]["value"];

const filtersFor = (view: View): Pick<TremendousListArgs, "status" | "delivery"> => {
  switch (view) {
    case "attention":
      return { delivery: "attention" };
    case "in_progress":
      return { status: "in_progress" };
    case "delivered":
      return { delivery: "delivered" };
    case "failed":
      return { status: "failed" };
    case "cancelled":
      return { delivery: "cancelled" };
    default:
      return {};
  }
};

const pageSize = 50;

/**
 * Every withdrawal paid as a Tremendous reward, customers' and resellers' together: BitoCard's live Tremendous balance,
 * the period's figures, rewards whose email bounced (resent, or cancelled with the money returned), and the list.
 * Tremendous gives BitoCard no card numbers, balances or redemption state, so none is shown.
 */
export default function TremendousPage() {
  return (
    <Suspense fallback={null}>
      <Tremendous />
    </Suspense>
  );
}

function Tremendous() {
  const params = useSearchParams();
  const router = useRouter();
  const [mode, setMode] = useState<"live" | "test">(params.get("mode") === "test" ? "test" : "live");
  const [days, setDays] = useState(Number(params.get("days")) || 30);
  const askedView = params.get("view");
  const [view, setView] = useState<View>(views.some(item => item.value === askedView) ? (askedView as View) : "all");
  const [holder, setHolder] = useState<"all" | "customer" | "reseller">("all");
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 300);
  const [page, setPage] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const overview = useTremendousOverviewQuery({ mode, days });
  const list = useTremendousPayoutsQuery({ mode, holder, ...filtersFor(view), ...(q ? { q } : {}), limit: pageSize, offset: page * pageSize });
  const prefetch = usePrefetchQuery("tremendousPayout");
  const filterId = useId();
  const data = overview.data;
  const account = data?.account;

  const resetPage = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setPage(0);
  };

  return (
    <AdminShell section="orders" current="/orders/tremendous" crumbs={[{ label: "Orders", href: "/orders" }, { label: "Tremendous payouts" }]}>
      <PageHeader
        title="Tremendous payouts"
        description="Customers' and resellers' withdrawals paid as a Tremendous reward, emailed to their own confirmed address. They choose a Visa card, a gift card or another product on Tremendous; BitoCard sees the order and the email, never the card."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => overview.refetch()} loading={overview.isFetching}>
              <RefreshCw className="size-4" aria-hidden /> Refresh
            </Button>
            <Button variant="secondary" onClick={() => setReportOpen(true)}>
              <ArrowDownToLine className="size-4" aria-hidden /> Report
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect id={`${filterId}-mode`} label="Mode" value={mode} onChange={value => resetPage(setMode)(value as "live" | "test")} options={[{ value: "live", label: "Live" }, { value: "test", label: "Sandbox" }]} />
        <FilterSelect
          id={`${filterId}-days`}
          label="Period"
          value={String(days)}
          onChange={value => setDays(Number(value))}
          options={[7, 30, 90, 365].map(value => ({ value: String(value), label: value === 365 ? "12 months" : `${value} days` }))}
        />
      </div>

      {overview.error && !data ? <Notice tone="red">{errorMessage(overview.error)}</Notice> : null}
      {account && mode === "live" && !account.configured ? (
        <Notice tone="amber">
          Tremendous is not set up for live payouts. Add the API key, a campaign or products and the webhook key on{" "}
          <AppLink href="/settings/integrations" className="font-semibold underline">
            Settings &gt; Integrations &gt; Tremendous
          </AppLink>
          , with Sandbox off.
        </Notice>
      ) : null}
      {account?.configured && !account.webhook ? <Notice tone="amber">The Tremendous webhook key is not set: payouts settle on the payments job only (every 10 minutes).</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Tremendous balance"
          tone="blue"
          icon={<Landmark />}
          loading={overview.isLoading}
          value={account?.balance ? units(account.balance.available, account.balance.currency) : mode === "test" ? "Sandbox" : "Not available"}
          footer={
            <p className="text-xs text-muted">
              {account?.balance
                ? `${account.balance.pending ? `${units(account.balance.pending, account.balance.currency)} pending · ` : ""}read ${formatRelative(account.read_at)}`
                : account?.balance_error
                  ? account.balance_error
                  : "Live mode only"}
            </p>
          }
        />
        <StatCard
          label={`Paid out, ${days} days`}
          tone="green"
          icon={<CheckCircle2 />}
          loading={overview.isLoading}
          value={data ? usd(data.totals.paid_usd_cents) : "—"}
          footer={<p className="text-xs text-muted">{data ? `${data.totals.paid_count} payouts${data.totals.average_usd_cents ? ` · average ${usd(data.totals.average_usd_cents)}` : ""}` : null}</p>}
        />
        <StatCard
          label="On its way"
          tone="amber"
          icon={<Clock />}
          loading={overview.isLoading}
          value={data ? usd(data.totals.in_progress_usd_cents) : "—"}
          footer={<p className="text-xs text-muted">{data ? `${data.totals.success_rate === null ? "No finished payouts yet" : `${Math.round(data.totals.success_rate * 100)}% of finished ones paid`}` : null}</p>}
        />
        <StatCard
          label="Needs action"
          tone="pink"
          icon={<AlertTriangle />}
          loading={overview.isLoading}
          value={data ? String(data.attention.bounced + data.attention.unsettled) : "—"}
          footer={
            data ? (
              <button type="button" className="text-xs font-semibold text-pink-600 hover:underline" onClick={() => resetPage(setView)("attention")}>
                {`${data.attention.bounced} emails bounced · ${data.attention.unsettled} unsettled over an hour`}
              </button>
            ) : null
          }
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Each day" description="Payouts paid and failed, and what was paid in US dollars (reference rates)." />
          <div className="p-5 sm:p-6">
            {data ? (
              <LineChart
                label="Tremendous payouts each day"
                labels={data.daily.map(day => day.date.slice(5))}
                series={[
                  { name: "Paid (US$)", color: "#ec4899", values: data.daily.map(day => day.paid_usd_cents), format: usd },
                  { name: "Paid", color: "#0f2a5f", values: data.daily.map(day => day.paid), format: value => String(value), axis: "right" },
                  { name: "Failed", color: "#94a3b8", values: data.daily.map(day => day.failed), format: value => String(value), axis: "right" },
                ]}
              />
            ) : (
              <div className="h-60" />
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Rewards' emails" description="Paid rewards, by how their email stands." />
          <div className="space-y-5 p-5 sm:p-6">
            <Bars
              empty="No paid rewards in this period."
              items={
                data
                  ? [
                      { label: "Delivered", value: data.delivery.delivered },
                      { label: "On its way", value: data.delivery.waiting },
                      { label: "Bounced", value: data.delivery.bounced },
                      { label: "Cancelled, money returned", value: data.delivery.cancelled },
                    ].filter(item => item.value > 0)
                  : []
              }
            />
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-subtle">Who withdrew</p>
              <Bars
                empty="Nobody yet."
                items={(data?.holders ?? []).filter(item => item.count).map(item => ({ label: item.kind === "customer" ? "Customers" : "Resellers", value: item.paid_usd_cents, display: `${usd(item.paid_usd_cents)} · ${item.paid_count} paid` }))}
              />
            </div>
          </div>
        </Card>
      </div>

      {data?.currencies.length ? (
        <Card>
          <CardHeader title="By currency" description={data.totals.unconverted.length ? `No reference rate for ${data.totals.unconverted.join(", ")}: left out of the US dollar totals.` : "Rewards are sent in the wallet's own currency."} />
          <DataTable
            searchable={false}
            caption="Tremendous payouts by currency"
            rows={data.currencies}
            rowKey={row => row.currency}
            columns={[
              { key: "currency", header: "Currency", cell: row => <span className="font-semibold">{row.currency}</span> },
              { key: "paid", header: "Paid", cell: row => `${formatMoney(row.paid, row.currency)} (${row.paid_count})` },
              { key: "way", header: "On its way", hideOnMobile: true, cell: row => `${formatMoney(row.in_progress, row.currency)} (${row.in_progress_count})` },
              { key: "failed", header: "Failed", hideOnMobile: true, cell: row => `${formatMoney(row.failed, row.currency)} (${row.failed_count})` },
              { key: "returned", header: "Cancelled, returned", hideOnMobile: true, cell: row => `${formatMoney(row.returned, row.currency)} (${row.returned_count})` },
              { key: "fees", header: "Tremendous fees", hideOnMobile: true, cell: row => formatMoney(row.fees, row.currency) },
              { key: "usd", header: "In US$", align: "right", cell: row => usd(row.paid_usd_cents) },
            ]}
          />
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Payouts" description="Newest first. Open one to check it with Tremendous, resend a bounced email or cancel the reward." />
        <div className="flex flex-col gap-3 px-5 pt-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <Tabs label="Show" value={view} onChange={resetPage(setView)} items={views.map(item => ({ value: item.value, label: item.label }))} />
          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              variant="pills"
              label="Who"
              value={holder}
              onChange={resetPage(setHolder)}
              items={[
                { value: "all", label: "Everyone" },
                { value: "customer", label: "Customers" },
                { value: "reseller", label: "Resellers" },
              ]}
            />
            <SearchBox label="Search payouts" placeholder="Reference, reward, name or email" value={search} onChange={resetPage(setSearch)} />
          </div>
        </div>
        {list.error && !list.data ? <Notice tone="red">{errorMessage(list.error)}</Notice> : null}
        <DataTable
          searchable={false}
          caption="Tremendous payouts"
          rows={list.data?.data}
          loading={list.isLoading}
          rowKey={row => `${row.kind}:${row.id}`}
          onRowClick={row => router.push(`/orders/tremendous/${row.kind}/${row.id}`)}
          onRowIntent={row => {
            prefetch({ kind: row.kind, id: row.id });
            router.prefetch(`/orders/tremendous/${row.kind}/${row.id}`);
          }}
          empty={view === "attention" ? "Nothing needs action." : "No Tremendous payouts."}
          columns={[
            {
              key: "amount",
              header: "Payout",
              cell: row => (
                <div className="space-y-0.5">
                  <AppLink href={`/orders/tremendous/${row.kind}/${row.id}`} className="font-semibold hover:underline">
                    {formatMoney(row.amount, row.currency)}
                  </AppLink>
                  <p className="font-mono text-xs text-muted">{row.reference}</p>
                </div>
              ),
            },
            {
              key: "holder",
              header: "Who",
              cell: row => (
                <div className="space-y-0.5 text-sm">
                  <AppLink href={row.kind === "customer" ? `/storefront/customers/${row.holder.id}` : `/resellers/${row.holder.id}`} className="font-semibold hover:underline">
                    {row.holder.name}
                  </AppLink>
                  <p className="text-xs text-muted">{`${row.kind === "customer" ? `Customer${row.holder.store ? ` · ${row.holder.store}` : ""}` : "Reseller"} · ${row.sent_to}`}</p>
                </div>
              ),
            },
            { key: "state", header: "State", cell: row => <TremendousState payout={row} /> },
            { key: "when", header: "When", hideOnMobile: true, cell: row => <span className="text-sm text-muted">{formatRelative(row.created_at)}</span> },
          ]}
        />
        <div className="flex items-center justify-between px-5 pb-5 sm:px-6">
          <p className="text-sm text-muted">{list.data ? `Page ${page + 1}` : null}</p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}>
              Newer
            </Button>
            <Button size="sm" variant="secondary" disabled={!list.data?.has_more} onClick={() => setPage(value => value + 1)}>
              Older
            </Button>
          </div>
        </div>
      </Card>
      {reportOpen ? <ReportDialog mode={mode} onClose={() => setReportOpen(false)} /> : null}
      <p className="flex items-center gap-2 text-xs text-muted">
        <Gift className="size-4" aria-hidden />
        <MailX className="size-4" aria-hidden />
        Tremendous lets BitoCard resend or cancel a reward only after its email bounced, and never once it has been redeemed.
      </p>
    </AdminShell>
  );
}

/** Downloads every Tremendous payout of a period as CSV. */
function ReportDialog({ mode, onClose }: { mode: "live" | "test"; onClose: () => void }) {
  const [range, setRange] = useState<DateRange>(defaultDateRange());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await downloadTremendousReport({ mode, from: range.from, to: range.to });
      onClose();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The report could not be downloaded.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Tremendous payouts report"
      description={`Every ${mode === "test" ? "sandbox" : "live"} payout made in the period, customers' and resellers', with its Tremendous order, reward, email and amounts.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={download} loading={busy}>
            Download CSV
          </Button>
        </>
      }
    >
      {problem ? <Notice tone="red">{problem}</Notice> : null}
      <DateRangePicker value={range} onChange={setRange} />
    </Dialog>
  );
}
