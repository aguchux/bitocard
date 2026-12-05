"use client";

import { useMemo, useState } from "react";
import {
  Ban,
  Banknote,
  Boxes,
  Code2,
  Gift,
  Globe2,
  LifeBuoy,
  ScanFace,
  ShieldAlert,
  ShoppingCart,
  Smartphone,
  Store,
  UserPlus,
  Wallet,
} from "lucide-react";
import { AfricaTileMap, africaTiles, AttentionStrip, Bars, Card, CardHeader, categoryName, countryName, formatNumber, formatRelative, formatShortDate, GlanceCard, LineChart, SeeMore, Tabs, Trend, percentChange } from "@bitocard/admin-ui";
import { AppLink } from "@bitocard/admin-ui/shell";
import type { Glance, GlanceAttention } from "@bitocard/api-client/admin";

// ---- Building blocks (shared with Seller HQ's home, in @bitocard/admin-ui) ----

export { africaTiles, Bars, countryName, GlanceCard, SeeMore };

/** Everything waiting on BitoCard's team, most urgent first. */
export function GlanceAttentionStrip({ items }: { items: GlanceAttention[] }) {
  return <AttentionStrip items={items} />;
}

type MapMetric = "customers" | "resellers";

export function PeopleMap({ countries }: { countries: Glance["countries"] }) {
  const [metric, setMetric] = useState<MapMetric>("customers");
  const byCode = useMemo(() => new Map(countries.map(item => [item.country, item])), [countries]);
  const value = (code: string) => byCode.get(code)?.[metric] ?? 0;
  const elsewhere = countries.filter(item => !africaTiles[item.country] && item[metric] > 0).sort((a, b) => b[metric] - a[metric]);
  const africa = Object.keys(africaTiles).reduce((sum, code) => sum + value(code), 0);

  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Globe2 className="size-5 text-brand-600" aria-hidden />
            Where people are
          </span>
        }
        description={`${formatNumber(africa)} ${metric} in Africa · ${formatNumber(elsewhere.reduce((sum, item) => sum + item[metric], 0))} elsewhere`}
        actions={
          <Tabs
            label="Map shows"
            variant="pills"
            value={metric}
            onChange={setMetric}
            items={[
              { value: "customers", label: "Customers" },
              { value: "resellers", label: "Resellers" },
            ]}
          />
        }
      />
      <div className="grid gap-6 px-5 pb-5 sm:grid-cols-[15rem_minmax(0,1fr)] sm:px-6">
        <AfricaTileMap
          values={new Map(Object.keys(africaTiles).map(code => [code, value(code)]))}
          noun={metric}
          href={code => (metric === "resellers" ? `/resellers?country=${code}` : "/storefront/customers")}
        />
        <div>
          <h3 className="text-sm font-semibold">Top countries</h3>
          <div className="mt-3">
            <Bars
              items={[...countries]
                .filter(item => item[metric] > 0)
                .sort((a, b) => b[metric] - a[metric])
                .slice(0, 8)
                .map(item => ({ label: `${countryName(item.country)} (${item.country})`, value: item[metric], href: metric === "resellers" ? `/resellers?country=${item.country}` : undefined }))}
              empty={`No ${metric} yet.`}
            />
          </div>
          {elsewhere.length ? (
            <p className="mt-4 text-xs text-muted">
              Outside Africa: {elsewhere.slice(0, 6).map(item => `${countryName(item.country)} ${formatNumber(item[metric])}`).join(" · ")}
              {elsewhere.length > 6 ? ` and ${elsewhere.length - 6} more` : ""}
            </p>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

export function SignupsCard({ glance }: { glance: Glance }) {
  const chart = useMemo(
    () => ({
      labels: glance.signups.map(point => formatShortDate(point.date)),
      series: [
        { name: "Customers", color: "#ff2382", values: glance.signups.map(point => point.customers), format: (value: number) => formatNumber(Math.round(value)) },
        { name: "Resellers", color: "#2563eb", values: glance.signups.map(point => point.resellers), format: (value: number) => formatNumber(Math.round(value)), axis: "right" as const },
      ],
    }),
    [glance.signups],
  );
  const joined = glance.customers.new + glance.resellers.new;
  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <UserPlus className="size-5 text-brand-600" aria-hidden />
            Sign-ups
          </span>
        }
        description={`Daily new customers and resellers, last ${glance.days} days`}
        actions={<SeeMore href="/storefront/customers" label="Customers" />}
      />
      <div className="grid gap-3 px-5 sm:grid-cols-2 sm:px-6">
        <div className="rounded-xl bg-pink-50 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-pink-700">New customers</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums">{formatNumber(glance.customers.new)}</p>
          <Trend change={percentChange(glance.customers.new, glance.customers.previous_new)} />
          <p className="mt-1 text-xs text-muted">{`${formatNumber(glance.customers.total)} in all · ${formatNumber(glance.customers.suspended)} suspended · ${formatNumber(glance.customers.deleted)} deleted`}</p>
        </div>
        <AppLink href="/resellers" className="rounded-xl bg-blue-50 p-4 hover:bg-blue-100">
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">New resellers</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums">{formatNumber(glance.resellers.new)}</p>
          <Trend change={percentChange(glance.resellers.new, glance.resellers.previous_new)} />
          <p className="mt-1 text-xs text-muted">{`${formatNumber(glance.resellers.active)} active · ${formatNumber(glance.resellers.pending)} pending · ${formatNumber(glance.resellers.suspended)} suspended · ${formatNumber(glance.resellers.test_accounts)} test`}</p>
        </AppLink>
      </div>
      <div className="px-3 pb-5 pt-2 sm:px-5">
        {joined > 0 ? <LineChart label="Daily sign-ups" height={200} labels={chart.labels} series={chart.series} /> : <p className="px-3 py-10 text-center text-sm text-muted">Nobody signed up in this period.</p>}
      </div>
    </Card>
  );
}

// ---- Blocks and blacklists ----

export function BlocksCard({ blocks }: { blocks: Glance["blocks"] }) {
  const domains = blocks.email_domains;
  return (
    <GlanceCard
      title="Blocks and blacklists"
      icon={Ban}
      href="/settings/email-domains"
      rows={[
        { label: "Email domains blocked", value: domains.blocked, href: "/settings/email-domains", tone: "red" },
        { label: "Popular throwaway domains blocked", value: domains.popular_blocked, href: "/settings/email-domains" },
        { label: "Domains added by BitoCard", value: domains.added_by_admins, href: "/settings/email-domains" },
        { label: "Throwaway domains in the library", value: domains.total, href: "/settings/email-domains" },
        { label: "Accounts on blocked domains, to be deleted", value: blocks.blocked_accounts.waiting, href: "/settings/email-domains", tone: "amber" },
        { label: "Accounts kept (money or open orders)", value: blocks.blocked_accounts.kept, href: "/settings/email-domains", tone: "amber" },
        { label: "Accounts deleted", value: blocks.blocked_accounts.deleted, href: "/settings/email-domains" },
        { label: "Mobile numbers blocked", value: blocks.blocked_numbers ?? 0, href: "/settings/fraud", tone: "red" },
        { label: "Bot checks failed or skipped today", value: blocks.bot_checks_failed_today ?? 0, href: "/settings/bot-protection", tone: "amber" },
        { label: "Resellers suspended", value: blocks.suspended.resellers, href: "/resellers?status=suspended", tone: "red" },
        { label: "Customers suspended", value: blocks.suspended.customers, href: "/storefront/customers", tone: "red" },
        { label: "Store domains suspended", value: blocks.suspended.store_domains, href: "/resellers/domains", tone: "red" },
        { label: "Own integrations suspended", value: blocks.suspended.connections, href: "/resellers/connections", tone: "red" },
        { label: "Support assistants suspended", value: blocks.suspended.assistants, href: "/support/assistants", tone: "red" },
      ]}
    >
      {domains.recently_blocked.length ? (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Recently blocked</h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {domains.recently_blocked.map(item => (
              <li key={item.domain} title={item.blocked_at ? `Blocked ${formatRelative(item.blocked_at)}` : undefined} className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800">
                {item.domain}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </GlanceCard>
  );
}

// ---- Every area ----

/** Every area of BitoCard as counts, each card linking to its page. */
export function GlanceSections({ glance }: { glance: Glance }) {
  const { orders, money, risk, support, identity, catalogue, trades, engagement, developers, stores } = glance;
  const period = `last ${glance.days} days`;
  return (
    <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
      <GlanceCard
        title={`Orders · ${period}`}
        icon={ShoppingCart}
        href="/orders"
        rows={[
          { label: "Orders placed", value: orders.total, href: "/orders" },
          { label: "Delivered", value: orders.completed, tone: "green" },
          { label: "Failed", value: orders.failed, tone: "red" },
          { label: "Refunded", value: orders.refunded, tone: "amber" },
          { label: "Processing now", value: orders.processing_now, href: "/orders/processing", tone: "amber" },
          { label: "Need review", value: orders.needs_review, href: "/orders/review", tone: "red" },
        ]}
      >
        <h3 className="mb-3 mt-1 text-xs font-semibold uppercase tracking-wide text-muted">By category</h3>
        <Bars items={orders.by_category.slice(0, 6).map(item => ({ label: categoryName(item.category), value: item.count }))} empty="No orders in this period." />
      </GlanceCard>

      <GlanceCard title="Best sellers" icon={Boxes} href="/catalog">
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Most ordered products</h3>
        <Bars items={orders.top_products.map(item => ({ label: item.name, value: item.count, href: "/catalog" }))} empty="No orders in this period." />
        <h3 className="mb-3 mt-5 text-xs font-semibold uppercase tracking-wide text-muted">Busiest resellers</h3>
        <Bars items={orders.top_resellers.map(item => ({ label: item.name, value: item.count, href: item.house ? undefined : `/resellers/${item.id}` }))} empty="No orders in this period." />
      </GlanceCard>

      <GlanceCard
        title={`Store checkouts · ${period}`}
        icon={Store}
        href="/orders"
        rows={[
          { label: "Waiting for payment", value: orders.checkouts.awaiting_payment },
          { label: "Paid, being delivered", value: orders.checkouts.paid, tone: "amber" },
          { label: "Delivered", value: orders.checkouts.completed, tone: "green" },
          { label: "Failed", value: orders.checkouts.failed, tone: "red" },
          { label: "Refund on its way", value: orders.checkouts.refund_pending, tone: "amber" },
          { label: "Refunded", value: orders.checkouts.refunded },
        ]}
      />

      <GlanceCard
        title={`Money in · ${period}`}
        icon={Wallet}
        href="/orders/fundings"
        rows={[
          { label: "Reseller top-ups paid", value: money.reseller_top_ups.succeeded, href: "/orders/fundings", tone: "green" },
          { label: "Customer top-ups paid", value: money.customer_top_ups.succeeded, href: "/orders/fundings", tone: "green" },
          { label: "Checkout payments paid", value: money.checkouts_paid.succeeded, tone: "green" },
          { label: "Bank transfers into account numbers", value: money.bank_transfers.succeeded, href: "/orders/reserved-accounts" },
          { label: "Payments still open", value: money.reseller_top_ups.pending + money.customer_top_ups.pending + money.checkouts_paid.pending, tone: "amber" },
          { label: "Payments failed", value: money.reseller_top_ups.failed + money.customer_top_ups.failed + money.checkouts_paid.failed, tone: "red" },
          { label: "Manual top-ups", value: money.manual_top_ups },
          { label: "Account numbers open", value: money.account_numbers, href: "/orders/reserved-accounts" },
        ]}
      />

      <GlanceCard
        title="Money out"
        icon={Banknote}
        href="/orders/fundings"
        rows={[
          { label: "Reseller payouts waiting", value: money.payouts.pending, tone: "amber" },
          { label: "Reseller payouts sending", value: money.payouts.processing, tone: "amber" },
          { label: `Reseller payouts paid (${period})`, value: money.payouts.paid, tone: "green" },
          { label: "Reseller payouts failed", value: money.payouts.failed, tone: "red" },
          { label: "Customer payouts waiting or sending", value: money.customer_payouts.pending + money.customer_payouts.processing, tone: "amber" },
          { label: `Customer payouts paid (${period})`, value: money.customer_payouts.paid, tone: "green" },
          { label: "Invoices unpaid", value: money.invoices_unpaid, tone: "amber" },
          { label: "Invoices overdue", value: money.invoices_overdue, tone: "red" },
        ]}
      />

      <GlanceCard
        title="Risk"
        icon={ShieldAlert}
        href="/orders/chargebacks"
        rows={[
          { label: "Chargebacks open", value: risk.chargebacks.open, href: "/orders/chargebacks", tone: "red" },
          { label: `Chargebacks opened (${period})`, value: risk.chargebacks.new, href: "/orders/chargebacks" },
          { label: `Chargebacks lost (${period})`, value: risk.chargebacks.lost, href: "/orders/chargebacks", tone: "red" },
          { label: "Disputes for BitoCard to decide", value: risk.disputes.with_bitocard, href: "/orders/disputes", tone: "red" },
          { label: "Disputes with resellers", value: risk.disputes.with_resellers, href: "/orders/disputes", tone: "amber" },
          { label: `Disputes opened (${period})`, value: risk.disputes.new, href: "/orders/disputes" },
        ]}
      />

      <GlanceCard
        title="Support"
        icon={LifeBuoy}
        href="/support"
        rows={[
          { label: "Tickets waiting for BitoCard", value: support.tickets.bitocard_open, href: "/support", tone: "red" },
          { label: "Tickets waiting for the requester", value: support.tickets.bitocard_pending, href: "/support" },
          { label: "Tickets open with resellers' stores", value: support.tickets.resellers_open },
          { label: `Tickets opened (${period})`, value: support.tickets.new },
          { label: `Tickets resolved (${period})`, value: support.tickets.resolved, tone: "green" },
          { label: "Chats waiting for a person", value: support.chats.waiting, href: "/support/chats", tone: "red" },
          { label: "Chats with BitoCard staff", value: support.chats.with_staff, href: "/support/chats" },
          { label: "Chats with an assistant", value: support.chats.with_assistant },
          { label: "Assistants answering", value: support.assistants_active, href: "/support/assistants" },
        ]}
      />

      <GlanceCard
        title="Identity checks"
        icon={ScanFace}
        href="/verifications"
        rows={[
          { label: "To decide", value: identity.in_review, href: "/verifications", tone: "red" },
          { label: "BitoCard Verify cases to review", value: identity.verify_to_review, href: "/verifications/verify", tone: "red" },
          { label: "Being filled in", value: identity.in_progress, href: "/verifications/all" },
          { label: `Approved (${period})`, value: identity.approved, tone: "green" },
          { label: `Declined (${period})`, value: identity.declined, tone: "amber" },
        ]}
      />

      <GlanceCard
        title="Stores and domains"
        icon={Store}
        href="/resellers/domains"
        rows={[
          { label: "Published stores", value: stores.published, href: "/resellers", tone: "green" },
          { label: "Draft stores", value: stores.draft },
          { label: `Stores created (${period})`, value: stores.created },
          { label: "Suspended stores", value: stores.suspended, tone: "red" },
          { label: "Store addresses failing", value: stores.addresses_failed, tone: "red" },
          { label: "Domains live", value: stores.domains.active, href: "/resellers/domains", tone: "green" },
          { label: "Domains being set up", value: stores.domains.pending, href: "/resellers/domains", tone: "amber" },
          { label: "Domains failed or expired", value: stores.domains.failed, href: "/resellers/domains", tone: "red" },
        ]}
      />

      <GlanceCard
        title="Catalogue and suppliers"
        icon={Boxes}
        href="/catalog"
        rows={[
          { label: "Products listed on bitocard.com", value: catalogue.listed, href: "/catalog" },
          { label: "Products in the catalogue", value: catalogue.products, href: "/catalog" },
          { label: `Suppliers switched on (of ${formatNumber(catalogue.suppliers)})`, value: catalogue.suppliers_enabled, href: "/catalog/suppliers" },
          { label: "Codes in BitoCard's stock", value: catalogue.stock_available, href: "/catalog/stock" },
          { label: `Stock codes sold (${period})`, value: catalogue.stock_sold, href: "/catalog/stock" },
          { label: "Supplier notifications failed", value: catalogue.supplier_notices_failed, href: "/orders/notifications", tone: "red" },
        ]}
      />

      <GlanceCard
        title="Trades and services"
        icon={Smartphone}
        href="/orders/airtime"
        rows={[
          { label: "Airtime sales to check", value: trades.airtime.sales_to_check, href: "/orders/airtime", tone: "red" },
          { label: "Airtime purchases to send", value: trades.airtime.purchases_to_send, href: "/orders/airtime", tone: "red" },
          { label: `Airtime sales (${period})`, value: trades.airtime.new, href: "/orders/airtime" },
          { label: "Gift cards sold to Prestmit, being checked", value: trades.gift_card_sales.pending, tone: "amber" },
          { label: `Gift cards sold (${period})`, value: trades.gift_card_sales.new },
          { label: "Bank deposits to check", value: trades.bank_deposits.to_check, href: "/orders/bank-deposits", tone: "red" },
          { label: `Bank deposits made (${period})`, value: trades.bank_deposits.new, href: "/orders/bank-deposits" },
          { label: "VPN accounts active", value: trades.vpn_active, href: "/orders/vpn" },
        ]}
      />

      <GlanceCard
        title={`Gifts and promotions · ${period}`}
        icon={Gift}
        href="/storefront/promotions"
        rows={[
          { label: "Gifts sent", value: engagement.gifts_sent },
          { label: "Gifts waiting to be claimed", value: engagement.gifts_open },
          { label: "Spins", value: engagement.spins, href: "/storefront/spins" },
          { label: "Welcome bonuses", value: engagement.promotions.welcome_bonus ?? 0, href: "/storefront/promotions" },
          { label: "Top-up bonuses", value: engagement.promotions.top_up_bonus ?? 0, href: "/storefront/promotions" },
          { label: "Referral bonuses", value: engagement.promotions.referral_bonus ?? 0, href: "/storefront/promotions" },
        ]}
      />

      <GlanceCard
        title="Developers and integrations"
        icon={Code2}
        href="/resellers/connections"
        rows={[
          { label: "API keys in use", value: developers.api_keys },
          { label: "Webhook endpoints on", value: developers.webhook_endpoints },
          { label: "Webhook endpoints switched off (failing)", value: developers.webhook_endpoints_disabled, tone: "amber" },
          { label: "Own integrations active", value: developers.connections.active, href: "/resellers/connections", tone: "green" },
          { label: "Own integrations to review", value: developers.connections.pending_review, href: "/resellers/connections", tone: "red" },
          { label: "Own integrations rejected", value: developers.connections.rejected, href: "/resellers/connections" },
        ]}
      />
    </div>
  );
}
