"use client";

import { useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { Banknote, FileText, Printer, ReceiptText, ShoppingCart, Wallet } from "lucide-react";
import {
  Badge,
  Card,
  CardHeader,
  DataTable,
  DateRangePicker,
  defaultDateRange,
  ErrorState,
  errorMessage,
  formatDate,
  formatDateTime,
  formatMoney,
  humanise,
  KeyValue,
  PageHeader,
  RefreshFailed,
  Select,
  Skeleton,
  StatCard,
  StatusBadge,
  type Column,
  type DateRange,
} from "@bitocard/admin-ui";
import { AdminShell, AppLink } from "@bitocard/admin-ui/shell";
import { type Mode, type ReportList, type ResellerReport, resellerReportPdfUrl, useResellerReportQuery } from "@bitocard/api-client/admin";

type Row<K extends keyof ResellerReport> = ResellerReport[K] extends ReportList<infer T> ? T : ResellerReport[K] extends Array<infer T> ? T : never;

const money = (amounts: Array<{ currency: string; amount: number }>) => (amounts.length ? amounts.map(m => formatMoney(m.amount, m.currency)).join(" · ") : "—");
const day = (iso: string | null) => (iso ? formatDate(iso) : "—");

/** A section of the report: its title, how many rows it shows of how many, then its table. */
function Section({ title, list, children }: { title: string; list?: { total: number; truncated: boolean; data: unknown[] }; children: ReactNode }) {
  const description = list ? (list.truncated ? `The newest ${list.data.length} of ${list.total.toLocaleString("en-GB")}. The PDF has the same rows.` : `${list.total.toLocaleString("en-GB")} in this period.`) : undefined;
  return (
    <Card>
      <CardHeader title={title} description={description} />
      {children}
    </Card>
  );
}

/**
 * Everything about one reseller in one place, for a period or all time, live or sandbox: the account, team, identity
 * checks, stores, wallets, fundings, orders, payouts, payout accounts, chargebacks, disputes, tickets, API keys and
 * webhooks, the ledger and the activity log. Download PDF gives the same report as a file (the API audits it).
 */
export default function ResellerReportPage() {
  const { id } = useParams<{ id: string }>();
  const [mode, setMode] = useState<Mode>("live");
  const [allTime, setAllTime] = useState(true);
  const [range, setRange] = useState<DateRange>(defaultDateRange());
  const query = { id, mode, ...(allTime ? {} : { from: range.from, to: range.to }) };
  const { data: report, error, isFetching, refetch } = useResellerReportQuery(query);
  const name = report?.account.name ?? "Reseller";

  return (
    <AdminShell
      section="resellers"
      current="/resellers"
      crumbs={[{ label: "Resellers", href: "/resellers" }, { label: name, href: `/resellers/${id}` }, { label: "Report" }]}
    >
      <PageHeader
        title={`Report: ${name}`}
        description="Everything about this reseller: account, team, stores, wallets, fundings, orders, payouts and activity."
        actions={
          report ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => window.print()} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-white px-4 text-sm font-semibold text-ink hover:bg-canvas print:hidden">
                <Printer className="size-4" aria-hidden /> Print
              </button>
              <a href={resellerReportPdfUrl(query)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-900 px-4 text-sm font-semibold text-white hover:bg-navy-800 print:hidden">
                <FileText className="size-4" aria-hidden /> Download PDF
              </a>
            </div>
          ) : null
        }
      />

      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <Select aria-label="Period" value={allTime ? "all" : "range"} onChange={event => setAllTime(event.target.value === "all")} className="w-auto">
          <option value="all">All time</option>
          <option value="range">Choose dates</option>
        </Select>
        {allTime ? null : <DateRangePicker value={range} onChange={setRange} />}
        <Select aria-label="Mode" value={mode} onChange={event => setMode(event.target.value as Mode)} className="w-auto">
          <option value="live">Live</option>
          <option value="test">Sandbox</option>
        </Select>
      </div>

      {!report && error ? (
        <Card>
          <ErrorState message={errorMessage(error, "Could not build this report.")} onRetry={refetch} />
        </Card>
      ) : !report ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <ReportBody report={report} stale={Boolean(error) && !isFetching} onRetry={refetch} />
      )}
    </AdminShell>
  );
}

function ReportBody({ report, stale, onRetry }: { report: ResellerReport; stale: boolean; onRetry: () => void }) {
  const a = report.account;
  const s = report.summary;

  const fundingColumns: Array<Column<Row<"fundings">>> = [
    { key: "date", header: "Date", cell: row => formatDateTime(row.date) },
    { key: "kind", header: "Kind", cell: row => humanise(row.kind) },
    { key: "method", header: "Method", cell: row => row.method, hideOnMobile: true },
    { key: "reference", header: "Reference", cell: row => <span className="font-mono text-xs">{row.reference}</span>, hideOnMobile: true },
    { key: "amount", header: "Amount", cell: row => formatMoney(row.amount, row.currency), align: "right" },
    { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
  ];
  const orderColumns: Array<Column<Row<"orders">>> = [
    { key: "date", header: "Date", cell: row => formatDateTime(row.date) },
    {
      key: "product",
      header: "Product",
      cell: row => (
        <AppLink href={`/orders/${row.id}`} className="font-medium text-blue-600 hover:underline">
          {row.product}
        </AppLink>
      ),
    },
    { key: "store", header: "Store", cell: row => row.store ?? "API", hideOnMobile: true },
    { key: "price", header: "Price", cell: row => formatMoney(row.price, row.currency), align: "right" },
    { key: "profit", header: "Profit", cell: row => formatMoney(row.profit, row.currency), align: "right", hideOnMobile: true },
    { key: "status", header: "Status", cell: row => <span className="inline-flex gap-1"><StatusBadge status={row.status} />{row.needs_review ? <Badge tone="amber">Review</Badge> : null}</span> },
    { key: "customer", header: "Customer ref", cell: row => row.customer_reference ?? "—", hideOnMobile: true },
  ];
  const payoutColumns: Array<Column<Row<"payouts">>> = [
    { key: "date", header: "Date", cell: row => formatDateTime(row.date) },
    { key: "to", header: "To", cell: row => row.to },
    { key: "amount", header: "Amount", cell: row => formatMoney(row.amount, row.currency), align: "right" },
    { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
    { key: "note", header: "Note", cell: row => row.note ?? "—", hideOnMobile: true },
  ];
  const ledgerColumns: Array<Column<Row<"ledger">>> = [
    { key: "date", header: "Date", cell: row => formatDateTime(row.date) },
    { key: "type", header: "Type", cell: row => humanise(row.type) },
    { key: "description", header: "Description", cell: row => row.description, hideOnMobile: true },
    {
      key: "change",
      header: "Wallet change",
      cell: row => (row.wallet_change && row.currency ? <span className={row.wallet_change > 0 ? "text-green-700" : "text-red-700"}>{row.wallet_change > 0 ? "+" : ""}{formatMoney(row.wallet_change, row.currency)}</span> : "—"),
      align: "right",
    },
  ];
  const activityColumns: Array<Column<Row<"activity">>> = [
    { key: "date", header: "When", cell: row => formatDateTime(row.date) },
    { key: "action", header: "Action", cell: row => <span className="font-mono text-xs">{row.action}</span> },
    { key: "target", header: "On", cell: row => humanise(row.target), hideOnMobile: true },
    { key: "actor", header: "By", cell: row => row.actor },
  ];

  return (
    <div className="space-y-6">
      {stale ? <RefreshFailed message="Could not refresh this report." onRetry={onRetry} /> : null}
      <p className="text-sm text-muted">
        {report.mode === "live" ? "Live" : "Sandbox"} · {report.period.from || report.period.to ? `${day(report.period.from)} to ${report.period.to ? formatDate(new Date(new Date(report.period.to).getTime() - 1).toISOString()) : "today"}` : "All time"} · generated {formatDateTime(report.generated_at)}
      </p>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Funded" value={money(s.fundings.amounts)} icon={<Wallet />} footer={<span className="text-xs text-muted">{s.fundings.count} fundings</span>} />
        <StatCard label="Sales" value={money(s.orders.sales)} icon={<ShoppingCart />} tone="blue" footer={<span className="text-xs text-muted">{s.orders.count} orders · {Object.entries(s.orders.by_status).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}</span>} />
        <StatCard label="Profit" value={money(s.orders.profit)} icon={<ReceiptText />} tone="green" />
        <StatCard label="Paid out" value={money(s.payouts.amounts)} icon={<Banknote />} tone="amber" footer={<span className="text-xs text-muted">{s.payouts.count} payouts</span>} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Account" />
          <div className="p-5 sm:p-6">
            <KeyValue
              items={[
                { label: "Status", value: <span className="inline-flex gap-2"><StatusBadge status={a.status} />{a.test_account ? <Badge tone="amber">Test account</Badge> : null}</span> },
                { label: "Country", value: a.country ?? "—" },
                { label: "Account type", value: humanise(a.account_type) },
                { label: "Joined", value: day(a.created_at) },
                { label: "Owner", value: a.owner ? `${a.owner.name} · ${a.owner.email}` : "—" },
                { label: "Owner mobile", value: a.owner?.phone ? `${a.owner.phone}${a.owner.phone_verified ? "" : " (not confirmed)"}` : "—" },
                { label: "Identity verified", value: a.verified_at ? `${day(a.verified_at)} · ${a.verified_name ?? ""}` : "No" },
                { label: "Business verified", value: a.kyb_verified_at ? `${day(a.kyb_verified_at)} · ${a.registered_name ?? ""}` : "No" },
                { label: "Business address", value: a.business_address ?? "—" },
                { label: "Disputes, chargebacks, tickets", value: `${s.disputes} · ${s.chargebacks} · ${s.tickets}` },
              ]}
            />
          </div>
        </Card>
        <Card>
          <CardHeader title="Wallets" description="Balances now." />
          <DataTable
            rows={report.wallets}
            rowKey={row => `${row.kind}-${row.currency}`}
            empty="No wallet yet."
            columns={[
              { key: "kind", header: "Account", cell: row => humanise(row.kind.replace(/^reseller_/, "")) },
              { key: "currency", header: "Currency", cell: row => row.currency },
              { key: "balance", header: "Balance", cell: row => formatMoney(row.balance, row.currency), align: "right" },
            ]}
          />
        </Card>
      </div>

      <Section title="Team">
        <DataTable
          rows={report.team}
          rowKey={row => row.email}
          columns={[
            { key: "name", header: "Name", cell: row => row.name },
            { key: "email", header: "Email", cell: row => row.email },
            { key: "phone", header: "Mobile", cell: row => (row.phone ? `${row.phone}${row.phone_verified ? "" : " (unconfirmed)"}` : "—"), hideOnMobile: true },
            { key: "role", header: "Role", cell: row => humanise(row.role) },
            { key: "mfa", header: "2-step", cell: row => row.two_step ?? "Off", hideOnMobile: true },
            { key: "seen", header: "Last sign-in", cell: row => day(row.last_sign_in_at), hideOnMobile: true },
          ]}
        />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Identity checks">
          <DataTable
            rows={report.identity_checks}
            rowKey={row => row.id}
            empty="No identity check yet."
            columns={[
              { key: "date", header: "Started", cell: row => day(row.created_at) },
              { key: "method", header: "Method", cell: row => humanise(row.method) },
              { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
              { key: "name", header: "Verified name", cell: row => row.verified_name ?? row.reason ?? "—", hideOnMobile: true },
            ]}
          />
        </Section>
        <Section title="Stores and domains">
          <DataTable
            rows={report.stores}
            rowKey={row => row.id}
            empty="No store yet."
            columns={[
              { key: "name", header: "Store", cell: row => <span><span className="font-medium">{row.name}</span><span className="block text-xs text-muted">{row.subdomain}.bitocard.com</span></span> },
              { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
              { key: "template", header: "Template", cell: row => humanise(row.template), hideOnMobile: true },
              { key: "domains", header: "Domains", cell: row => row.domains.map(d => `${d.name} (${humanise(d.status)})`).join(", ") || "—" },
            ]}
          />
        </Section>
      </div>

      <Section title="Fundings" list={report.fundings}>
        <DataTable rows={report.fundings.data} rowKey={row => row.id} columns={fundingColumns} empty="No funding in this period." />
      </Section>
      <Section title="Orders" list={report.orders}>
        <DataTable rows={report.orders.data} rowKey={row => row.id} columns={orderColumns} empty="No order in this period." />
      </Section>
      <Section title="Payouts" list={report.payouts}>
        <DataTable rows={report.payouts.data} rowKey={row => row.id} columns={payoutColumns} empty="No payout in this period." />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Payout accounts">
          <DataTable
            rows={report.bank_accounts}
            rowKey={row => `${row.bank}-${row.last4}-${row.added_at}`}
            empty="No payout account."
            columns={[
              { key: "bank", header: "Bank or network", cell: row => `${row.bank} ••${row.last4}` },
              { key: "name", header: "Name", cell: row => row.name },
              { key: "added", header: "Added", cell: row => day(row.added_at), hideOnMobile: true },
              { key: "removed", header: "Removed", cell: row => day(row.removed_at), hideOnMobile: true },
            ]}
          />
        </Section>
        <Section title="Chargebacks" list={report.chargebacks}>
          <DataTable
            rows={report.chargebacks.data}
            rowKey={row => row.id}
            empty="No chargeback in this period."
            columns={[
              { key: "date", header: "Opened", cell: row => day(row.date) },
              { key: "amount", header: "Amount", cell: row => formatMoney(row.amount, row.currency), align: "right" },
              { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
              { key: "short", header: "Shortfall", cell: row => formatMoney(row.shortfall, row.currency), align: "right", hideOnMobile: true },
            ]}
          />
        </Section>
        <Section title="Disputes" list={report.disputes}>
          <DataTable
            rows={report.disputes.data}
            rowKey={row => row.id}
            empty="No dispute in this period."
            columns={[
              { key: "number", header: "Dispute", cell: row => <AppLink href={`/orders/disputes/${row.id}`} className="font-medium text-blue-600 hover:underline">{row.number}</AppLink> },
              { key: "subject", header: "Subject", cell: row => row.subject },
              { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
            ]}
          />
        </Section>
        <Section title="Support tickets" list={report.tickets}>
          <DataTable
            rows={report.tickets.data}
            rowKey={row => row.id}
            empty="No ticket in this period."
            columns={[
              { key: "number", header: "Ticket", cell: row => <AppLink href={`/support/${row.id}`} className="font-medium text-blue-600 hover:underline">{row.number}</AppLink> },
              { key: "subject", header: "Subject", cell: row => row.subject },
              { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
            ]}
          />
        </Section>
        <Section title="API keys">
          <DataTable
            rows={report.api_keys}
            rowKey={row => `${row.prefix}-${row.created_at}`}
            empty="No API key."
            columns={[
              { key: "name", header: "Key", cell: row => <span><span className="font-medium">{row.name}</span><span className="block font-mono text-xs text-muted">{row.prefix}…</span></span> },
              { key: "store", header: "Store", cell: row => row.store, hideOnMobile: true },
              { key: "used", header: "Last used", cell: row => day(row.last_used_at) },
              { key: "revoked", header: "Revoked", cell: row => day(row.revoked_at) },
            ]}
          />
        </Section>
        <Section title="Webhook endpoints">
          <DataTable
            rows={report.webhooks}
            rowKey={row => `${row.url}-${row.created_at}`}
            empty="No webhook endpoint."
            columns={[
              { key: "url", header: "Address", cell: row => <span className="break-all font-mono text-xs">{row.url}</span> },
              { key: "store", header: "Store", cell: row => row.store, hideOnMobile: true },
              { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
            ]}
          />
        </Section>
      </div>

      <Section title="Ledger" list={report.ledger}>
        <DataTable rows={report.ledger.data} rowKey={row => row.reference} columns={ledgerColumns} empty="No ledger entry in this period." />
      </Section>
      <Section title="Activity" list={report.activity}>
        <DataTable rows={report.activity.data} rowKey={row => `${row.date}-${row.action}-${row.actor}`} columns={activityColumns} empty="No activity in this period." />
      </Section>
    </div>
  );
}
