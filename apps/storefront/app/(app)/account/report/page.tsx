import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, CircleCheck, CircleX, Download, Percent, ReceiptText, RotateCcw, ShoppingBag, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { formatFace, storeReportPeriods, type CheckoutStatus, type StoreCustomerReport } from "@bitocard/api-client/storefront";
import { CategoryBars, OutcomeBar, SpendChart } from "@/components/app/report-charts";
import { StatusPill } from "@/components/store/order-status";
import { customerApi } from "@/lib/customer";
import { percent, reportApiPath, reportHref, reportPdfHref, reportPeriod } from "@/lib/report";

export const metadata: Metadata = { title: "Your report" };

const card = "rounded-3xl bg-white p-5 ring-1 ring-slate-200/70";
const date = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(iso));
const amounts = (list: Array<{ amount: number; currency: string }>, currency: string) => (list.length ? list.map(item => formatFace(item.amount, item.currency)).join(" + ") : formatFace(0, currency));

function Tile({ icon: Icon, label, value, note, tone }: { icon: LucideIcon; label: string; value: string; note?: string; tone: string }) {
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-3xl bg-white p-4 ring-1 ring-slate-200/70">
      <span className={`grid size-10 shrink-0 place-items-center rounded-2xl ${tone}`}>
        <Icon className="size-5" aria-hidden="true" strokeWidth={2.25} />
      </span>
      <div className="min-w-0">
        <p className="text-sm text-slate-600">{label}</p>
        <p className="text-xl leading-tight font-extrabold tracking-tight break-words text-navy-900">{value}</p>
        {note ? <p className="text-xs text-slate-500">{note}</p> : null}
      </div>
    </div>
  );
}

/**
 * The customer's report: their figures since they joined (or a recent period), what they spent per day or month,
 * how their orders ended, their categories and products, money in and out of their wallets and the latest of each,
 * with the whole of it as a PDF to download.
 */
export default async function ReportPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const period = reportPeriod((await searchParams).period);
  const result = await customerApi<StoreCustomerReport>("GET", reportApiPath(period));
  const report = result.ok ? result.data : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/account/orders" className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-slate-600 hover:text-navy-900 lg:hidden">
            <ChevronLeft className="size-4" aria-hidden="true" /> Orders
          </Link>
          <h1 className="text-2xl font-extrabold">Your report</h1>
          <p className="mt-1 text-sm text-slate-600">
            {report ? `${report.period.label}: ${date(report.period.from)} to ${date(report.period.to)}${report.mode === "test" ? " · test orders" : ""}` : "Everything you bought, got back and moved."}
          </p>
        </div>
        <a href={reportPdfHref(period)} download className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-brand-500 px-4 text-sm font-bold text-white hover:bg-brand-600">
          <Download className="size-4" aria-hidden="true" /> Download PDF
        </a>
      </div>

      <nav aria-label="Period" className="flex flex-wrap gap-2">
        {storeReportPeriods.map(item => (
          <Link
            key={item.key}
            href={reportHref(item.key)}
            aria-current={item.key === period ? "page" : undefined}
            className={`inline-flex min-h-10 items-center rounded-full px-4 text-sm font-semibold ring-1 ${item.key === period ? "bg-navy-900 text-white ring-navy-900" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"}`}>
            {item.label}
          </Link>
        ))}
      </nav>

      {!report ? (
        <p className={`${card} text-slate-600`} role="alert">
          Your report cannot be shown right now. Try again shortly.
        </p>
      ) : (
        <>
          <section aria-label="At a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile icon={ShoppingBag} tone="bg-pink-100 text-brand-500" label="Spent" value={amounts(report.spent, report.currency)} note="On delivered orders" />
            <Tile icon={ReceiptText} tone="bg-blue-100 text-azure-500" label="Orders" value={String(report.orders.total)} note={report.orders.in_progress ? `${report.orders.in_progress} on the way` : undefined} />
            <Tile icon={CircleCheck} tone="bg-emerald-100 text-emerald-600" label="Delivered" value={String(report.orders.successful)} />
            <Tile icon={Percent} tone="bg-indigo-100 text-navy-900" label="Success rate" value={percent(report.success_rate_bps)} note={report.average_order ? `Average ${formatFace(report.average_order.amount, report.average_order.currency)}` : undefined} />
            <Tile icon={RotateCcw} tone="bg-slate-100 text-slate-600" label="Refunded" value={String(report.orders.refunded)} note={report.refunded.length ? amounts(report.refunded, report.currency) : undefined} />
            <Tile icon={CircleX} tone="bg-rose-100 text-rose-600" label="Failed" value={String(report.orders.failed)} note="Payments not completed" />
            <Tile icon={ArrowDownLeft} tone="bg-emerald-100 text-emerald-600" label="Into your wallets" value={amounts(report.wallet.in, report.currency)} />
            <Tile icon={ArrowUpRight} tone="bg-amber-100 text-amber-700" label="Out of your wallets" value={amounts(report.wallet.out, report.currency)} />
          </section>

          <section aria-labelledby="spend" className={card}>
            <h2 id="spend" className="mb-3 font-extrabold text-navy-900">
              Spent per {report.period.bucket} <span className="text-sm font-normal text-slate-500">({report.currency})</span>
            </h2>
            <SpendChart report={report} />
          </section>

          <section aria-labelledby="outcomes" className={card}>
            <h2 id="outcomes" className="mb-3 font-extrabold text-navy-900">
              How your orders ended
            </h2>
            <OutcomeBar orders={report.orders} />
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section aria-labelledby="categories" className={card}>
              <h2 id="categories" className="mb-3 font-extrabold text-navy-900">
                What you bought
              </h2>
              <CategoryBars report={report} />
            </section>
            <section aria-labelledby="top" className={card}>
              <h2 id="top" className="mb-3 font-extrabold text-navy-900">
                Most bought
              </h2>
              {report.top_products.length ? (
                <ol className="divide-y divide-slate-100">
                  {report.top_products.map((product, i) => (
                    <li key={product.name} className="flex items-center gap-3 py-2.5">
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate font-semibold text-navy-900">{product.name}</span>
                      <span className="text-sm text-slate-600">{product.count}×</span>
                      <span className="text-sm font-semibold text-navy-900">{formatFace(product.amount, product.currency)}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-slate-500">Nothing delivered in this period yet.</p>
              )}
            </section>
          </div>

          <section aria-labelledby="wallets" className={card}>
            <h2 id="wallets" className="mb-1 font-extrabold text-navy-900">
              Your wallets
            </h2>
            <p className="mb-3 text-sm text-slate-600">
              <Wallet className="mr-1 inline size-4 align-[-2px]" aria-hidden="true" />
              Balance now: {report.wallet.balances.length ? amounts(report.wallet.balances, report.currency) : "no wallet yet"}
            </p>
            {report.wallet.by_type.length ? (
              <ul className="divide-y divide-slate-100">
                {report.wallet.by_type.map(row => (
                  <li key={`${row.label}:${row.direction}:${row.currency}`} className="flex items-center gap-3 py-2.5 text-sm">
                    {row.direction === "in" ? <ArrowDownLeft className="size-4 shrink-0 text-emerald-600" aria-label="In" /> : <ArrowUpRight className="size-4 shrink-0 text-amber-700" aria-label="Out" />}
                    <span className="min-w-0 flex-1 font-semibold text-navy-900">{row.label}</span>
                    <span className="text-slate-500">{row.count}×</span>
                    <span className={`font-semibold ${row.direction === "in" ? "text-emerald-700" : "text-navy-900"}`}>
                      {row.direction === "in" ? "+" : "−"}
                      {formatFace(row.amount, row.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No money moved in or out of your wallets in this period.</p>
            )}
          </section>

          <section aria-labelledby="recent-orders" className={card}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 id="recent-orders" className="font-extrabold text-navy-900">
                Orders <span className="text-sm font-normal text-slate-500">({report.order_list.total})</span>
              </h2>
              <Link href="/account/orders" className="inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-brand-500 hover:underline">
                All orders <ChevronRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
            {report.order_list.data.length ? (
              <ul className="divide-y divide-slate-100">
                {report.order_list.data.map(order => (
                  <li key={order.id}>
                    <Link href={`/account/orders/${order.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 hover:bg-slate-50 sm:flex-nowrap">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-navy-900">{order.product}</span>
                        <span className="block text-xs text-slate-500">{[order.recipient, date(order.created_at)].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className="font-semibold text-navy-900">{formatFace(order.amount, order.currency)}</span>
                      <StatusPill status={order.status as CheckoutStatus} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No orders in this period.</p>
            )}
            {report.order_list.total > report.order_list.data.length ? <p className="mt-2 text-xs text-slate-500">The newest {report.order_list.data.length}; the PDF has every one.</p> : null}
          </section>

          <section aria-labelledby="recent-wallet" className={card}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 id="recent-wallet" className="font-extrabold text-navy-900">
                Wallet movements <span className="text-sm font-normal text-slate-500">({report.wallet_list.total})</span>
              </h2>
              <Link href="/account/wallet/transactions" className="inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-brand-500 hover:underline">
                Transactions <ChevronRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
            {report.wallet_list.data.length ? (
              <ul className="divide-y divide-slate-100">
                {report.wallet_list.data.map(item => (
                  <li key={item.id} className="flex items-center gap-3 py-3 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-navy-900">{item.description}</span>
                      <span className="block text-xs text-slate-500">
                        {item.label} · {date(item.created_at)}
                      </span>
                    </span>
                    <span className={`font-semibold ${item.amount >= 0 ? "text-emerald-700" : "text-navy-900"}`}>
                      {item.amount >= 0 ? "+" : "−"}
                      {formatFace(Math.abs(item.amount), item.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No wallet movements in this period.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
