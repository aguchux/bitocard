"use client";

import { useMemo, useState } from "react";
import { Banknote, Boxes, CircleDollarSign, FlaskConical, Globe2, MousePointerClick, PieChart, ShoppingCart, TrendingUp, Users } from "lucide-react";
import {
  AfricaTileMap,
  AttentionStrip,
  Bars,
  Card,
  CardHeader,
  categoryName,
  countryName,
  errorMessage,
  formatMoney,
  formatNumber,
  formatRelative,
  GlanceCard,
  LineChart,
  Notice,
  percentChange,
  Skeleton,
  StatCard,
  Tabs,
  Trend,
} from "@bitocard/admin-ui";
import { AppLink } from "@bitocard/admin-ui/shell";
import { type ResellerInsights, useResellerInsightsQuery } from "@bitocard/api-client/reseller";

const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** Orders or customers on the map of Africa, with the top countries beside it. */
function WhereMap({ data }: { data: ResellerInsights }) {
  const [metric, setMetric] = useState<"orders" | "customers">("orders");
  const rows = useMemo(
    () => (metric === "orders" ? data.countries.map(item => ({ country: item.country, value: item.orders })) : data.customers.countries.map(item => ({ country: item.country, value: item.customers }))),
    [data, metric],
  );
  const values = useMemo(() => new Map(rows.map(row => [row.country, row.value])), [rows]);
  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Globe2 className="size-5 text-brand-600" aria-hidden />
            Where they are
          </span>
        }
        description={metric === "orders" ? "Orders by the country each product is for." : "Your stores' customers by their country."}
        actions={
          <Tabs
            label="Map shows"
            variant="pills"
            value={metric}
            onChange={setMetric}
            items={[
              { value: "orders", label: "Orders" },
              { value: "customers", label: "Customers" },
            ]}
          />
        }
      />
      <div className="grid gap-6 px-5 pb-5 sm:grid-cols-[15rem_minmax(0,1fr)] sm:px-6">
        <AfricaTileMap values={values} noun={metric} />
        <div>
          <h3 className="text-sm font-semibold">Top countries</h3>
          <div className="mt-3">
            <Bars items={rows.filter(row => row.value > 0).slice(0, 8).map(row => ({ label: `${countryName(row.country)} (${row.country})`, value: row.value }))} empty={`No ${metric} yet.`} />
          </div>
        </div>
      </div>
    </Card>
  );
}

/** The sandbox tests: calls, failures and the commonest error, linking to the API logs. */
function SandboxTests({ data }: { data: ResellerInsights }) {
  const calls = data.sandbox_requests;
  return (
    <GlanceCard
      title="Sandbox tests"
      icon={FlaskConical}
      href="/developers/logs"
      description={calls.last_at ? `Last call ${formatRelative(calls.last_at)}` : "Calls with a sandbox key appear here."}
      rows={[
        { label: "API calls", value: calls.total },
        { label: "Succeeded", value: calls.success_rate === null ? "–" : `${calls.success_rate}%`, tone: "green" },
        { label: "Failed", value: calls.failed, tone: "red", href: "/developers/logs" },
        { label: "Typical time", value: calls.avg_ms === null ? "–" : `${formatNumber(calls.avg_ms)} ms` },
      ]}
    >
      {calls.total ? (
        <LineChart
          label="Sandbox calls each day"
          height={170}
          labels={calls.series.map(item => shortDay(item.day))}
          series={[
            { name: "Calls", color: "#2563eb", values: calls.series.map(item => item.total), format: formatNumber },
            { name: "Failed", color: "#dc2626", values: calls.series.map(item => item.failed), format: formatNumber },
          ]}
        />
      ) : null}
      {calls.top_errors.length ? (
        <p className="mt-3 text-xs text-muted">
          Commonest error:{" "}
          <AppLink href={`/developers/logs?q=${encodeURIComponent(calls.top_errors[0].code)}`} className="font-mono text-red-700 hover:underline">
            {calls.top_errors[0].code}
          </AppLink>{" "}
          ({formatNumber(calls.top_errors[0].count)})
        </p>
      ) : null}
    </GlanceCard>
  );
}

/**
 * Seller HQ's home analytics: what waits on the team, sales against the period before, the daily trend, categories and
 * best sellers, store against API, where orders and customers are, customers, store traffic, money in and out, and the
 * sandbox tests. In the dashboard's mode (live or sandbox).
 */
export function HomeInsights({ seesMoney, seesDevelopers }: { seesMoney: boolean; seesDevelopers: boolean }) {
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const query = useResellerInsightsQuery({ days: Number(days) as 7 | 30 | 90 });
  const data = query.data;
  if (!data) {
    if (query.isError) return <Notice tone="red" title="The figures could not be loaded">{errorMessage(query.error)}</Notice>;
    return <Skeleton className="h-96 w-full rounded-2xl" />;
  }
  const currency = data.currency;
  const money = (minor: number) => (currency ? formatMoney(minor, currency) : "–");
  const labels = data.series.map(item => shortDay(item.day));
  const channelTotal = data.channels.store + data.channels.api;
  const wallet = data.wallet ?? { top_ups: [], payouts: [], payouts_in_progress: 0 };

  return (
    <section aria-label="Your business at a glance" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink">Your business at a glance</h2>
          <p className="text-sm text-muted">{`Since ${shortDay(data.from)}${data.mode === "test" ? " · Sandbox" : ""}`}</p>
        </div>
        <Tabs
          variant="pills"
          label="Period"
          value={days}
          onChange={setDays}
          items={[
            { value: "7", label: "7 days" },
            { value: "30", label: "30 days" },
            { value: "90", label: "90 days" },
          ]}
        />
      </div>

      <AttentionStrip items={data.attention} clear="Nothing is waiting on your team right now." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Orders" tone="blue" icon={<ShoppingCart />} value={formatNumber(data.sales.orders)} footer={<Trend change={percentChange(data.sales.orders, data.sales.previous_orders)} />} />
        <StatCard label="Sales" icon={<CircleDollarSign />} value={money(data.sales.revenue)} footer={<Trend change={percentChange(data.sales.revenue, data.sales.previous_revenue)} />} />
        {seesMoney ? <StatCard label="Your profit" tone="green" icon={<TrendingUp />} value={money(data.sales.profit)} footer={<Trend change={percentChange(data.sales.profit, data.sales.previous_profit)} />} /> : null}
        <StatCard
          label="Delivered"
          tone="violet"
          icon={<PieChart />}
          value={data.sales.success_rate === null ? "–" : `${data.sales.success_rate}%`}
          footer={<span className="text-xs text-muted">{`${formatNumber(data.sales.completed)} delivered · ${formatNumber(data.sales.failed)} failed · ${formatNumber(data.sales.refunded)} refunded`}</span>}
        />
      </div>

      <Card className="p-5 sm:p-6">
        <CardHeader title="Sales each day" description={currency ? `Delivered orders in ${currency}, with every order placed (UTC).` : "Orders placed each day (UTC)."} />
        <div className="mt-4">
          <LineChart
            label="Sales and orders each day"
            labels={labels}
            width={1200}
            height={220}
            series={[
              ...(currency ? [{ name: "Sales", color: "#ff2382", values: data.series.map(item => item.revenue), format: money }] : []),
              ...(currency && seesMoney ? [{ name: "Profit", color: "#059669", values: data.series.map(item => item.profit), format: money }] : []),
              { name: "Orders", color: "#2563eb", values: data.series.map(item => item.orders), format: formatNumber, axis: "right" as const },
            ]}
          />
        </div>
        {data.sales.average_order !== null ? <p className="mt-3 text-xs text-muted">{`Average delivered order ${money(data.sales.average_order)}`}</p> : null}
        {data.sales.other_currencies.length ? (
          <p className="mt-1 text-xs text-muted">{`Also: ${data.sales.other_currencies.map(item => `${formatNumber(item.orders)} orders in ${item.currency} (${formatMoney(item.revenue, item.currency)})`).join(" · ")}`}</p>
        ) : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <GlanceCard title="Categories" icon={Boxes} href="/orders">
          <Bars items={data.categories.map(item => ({ label: categoryName(item.category), value: item.orders }))} empty="No orders in this period." />
        </GlanceCard>
        <GlanceCard title="Best sellers" icon={TrendingUp} href="/catalogue">
          <Bars items={data.top_products.map(item => ({ label: item.name, value: item.orders, display: `${formatNumber(item.orders)}${currency && item.revenue ? ` · ${money(item.revenue)}` : ""}` }))} empty="No orders in this period." />
        </GlanceCard>
        <GlanceCard
          title="Where orders come from"
          icon={MousePointerClick}
          href="/orders"
          rows={[
            { label: "Your stores", value: data.channels.store },
            { label: "Your API (your own systems)", value: data.channels.api },
          ]}
        >
          {channelTotal ? (
            <div className="mb-4 flex h-2.5 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${Math.round((data.channels.store / channelTotal) * 100)}% from your stores`}>
              <div className="bg-brand-500" style={{ width: `${(data.channels.store / channelTotal) * 100}%` }} />
              <div className="bg-blue-500" style={{ width: `${(data.channels.api / channelTotal) * 100}%` }} />
            </div>
          ) : null}
          {data.channels.by_store.length > 1 ? <Bars items={data.channels.by_store.map(item => ({ label: item.name, value: item.orders }))} empty="" /> : null}
        </GlanceCard>
      </div>

      <WhereMap data={data} />

      <div className="grid gap-4 lg:grid-cols-2">
        <GlanceCard
          title="Customers"
          icon={Users}
          href="/store/customers"
          rows={[
            { label: "Customers of your stores", value: data.customers.total },
            { label: "New in this period", value: data.customers.new, tone: "green" },
            { label: "Checkouts waiting for payment", value: data.checkouts.awaiting_payment },
            { label: "Checkouts refunded", value: data.checkouts.refunded + data.checkouts.refund_pending, tone: "amber" },
          ]}
        >
          <Trend change={percentChange(data.customers.new, data.customers.previous_new)} caption="new customers vs. previous period" />
          {data.customers.signups.some(item => item.customers) ? (
            <div className="mt-3">
              <LineChart label="New customers each day" height={170} labels={data.customers.signups.map(item => shortDay(item.day))} series={[{ name: "New customers", color: "#7c3aed", values: data.customers.signups.map(item => item.customers), format: formatNumber }]} />
            </div>
          ) : null}
        </GlanceCard>
        <GlanceCard
          title="Store traffic"
          icon={Globe2}
          href="/store/domains"
          rows={[
            { label: "Visitors", value: data.traffic.visitors },
            { label: "Page views", value: data.traffic.views },
            { label: "Stores published", value: `${formatNumber(data.stores.published)} of ${formatNumber(data.stores.total)}` },
          ]}
        >
          {data.traffic.views ? (
            <LineChart
              label="Store visitors each day"
              height={170}
              labels={data.traffic.daily.map(item => shortDay(item.day))}
              series={[
                { name: "Visitors", color: "#ff2382", values: data.traffic.daily.map(item => item.visitors), format: formatNumber },
                { name: "Views", color: "#94a3b8", values: data.traffic.daily.map(item => item.views), format: formatNumber, axis: "right" },
              ]}
            />
          ) : (
            <p className="text-sm text-muted">No visits yet. Visits are counted without cookies once your store is published.</p>
          )}
        </GlanceCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {seesMoney && data.wallet ? (
          <GlanceCard
            title="Money in and out"
            icon={Banknote}
            href="/wallet"
            rows={[
              ...(wallet.top_ups.length ? wallet.top_ups.map(item => ({ label: `Topped up (${item.count})`, value: formatMoney(item.amount, item.currency), tone: "green" as const })) : [{ label: "Topped up", value: 0 }]),
              ...(wallet.payouts.length ? wallet.payouts.map(item => ({ label: `Paid out (${item.count})`, value: formatMoney(item.amount, item.currency) })) : [{ label: "Paid out", value: 0 }]),
              { label: "Payouts on their way", value: wallet.payouts_in_progress, href: "/wallet/payouts" },
            ]}
          />
        ) : null}
        {seesDevelopers ? <SandboxTests data={data} /> : null}
      </div>
    </section>
  );
}
