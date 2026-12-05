"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ArrowRightLeft, DollarSign, Gift, Users } from "lucide-react";
import { CustomerProgress } from "@/components/spin-progress";
import {
  Card,
  CardHeader,
  DataTable,
  errorMessage,
  FilterSelect,
  formatDateTime,
  formatMoney,
  Notice,
  PageHeader,
  StatCard,
  type Column,
} from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  type Mode,
  type SpinReward,
  useSpinRewardsQuery,
} from "@bitocard/api-client/admin";

const columns: Array<Column<SpinReward>> = [
  {
    key: "customer",
    header: "Customer",
    cell: (spin) => (
      <AppLink
        href={`/storefront/customers/${spin.customer.id}`}
        className="text-brand-600 hover:underline"
      >
        {spin.customer.email}
      </AppLink>
    ),
  },
  {
    key: "won",
    header: "Won",
    cell: (spin) => (
      <span className="font-semibold text-ink">
        {formatMoney(spin.amount, spin.currency)}
      </span>
    ),
  },
  { key: "number", header: "Spin", cell: (spin) => `#${spin.number}` },
  {
    key: "date",
    header: "Date",
    hideOnMobile: true,
    cell: (spin) => formatDateTime(spin.created_at),
  },
];

/**
 * Storefront > Spin and win: what customers won spin by spin, their progress and what they moved into their store
 * wallet. Each market's wheel, switches and limits are on Settings > Spin and win.
 */
export default function SpinRewardsPage() {
  // useSearchParams needs a Suspense boundary (a customer's page links here with ?customer=<id>).
  return (
    <Suspense>
      <SpinRewards />
    </Suspense>
  );
}

function SpinRewards() {
  const admin = useAdmin();
  const customer = useSearchParams().get("customer") ?? undefined;
  const [mode, setMode] = useState<Mode>("live");
  const spins = useSpinRewardsQuery({
    mode,
    ...(customer ? { customer_id: customer } : {}),
  });
  const editable = can(admin, "operations");
  const won = spins.data?.totals.won ?? [];
  const spinCount = spins.data?.totals.spins ?? 0;
  return (
    <AdminShell
      section="storefront"
      current="/storefront/spins"
      crumbs={[
        { label: "Storefront", href: "/storefront" },
        { label: "Spin and win" },
      ]}
    >
      <PageHeader
        title="Spin and win"
        description="What customers won, how far each has got and what they moved into their wallets."
      />
      <div className="mt-6">
        <Notice tone="blue">
          Each market&rsquo;s wheel, switches, daily spins and visitor spins are
          on{" "}
          <AppLink
            href="/settings/spin-and-win"
            className="font-semibold text-brand-600 hover:underline"
          >
            Settings &gt; Spin and win
          </AppLink>
          .
        </Notice>
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <FilterSelect
          id="spins-mode"
          label="Mode"
          value={mode}
          onChange={(value) => setMode(value as Mode)}
          options={[
            { value: "live", label: "Live" },
            { value: "test", label: "Test" },
          ]}
        />
        {customer ? (
          <AppLink
            href="/storefront/spins"
            className="self-end pb-2 text-sm text-brand-600 hover:underline"
          >
            Show every customer
          </AppLink>
        ) : null}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<DollarSign />}
          label="Won"
          value={
            won.length
              ? won
                  .map((item) => formatMoney(item.amount, item.currency))
                  .join(" · ")
              : "Nothing yet"
          }
          footer={
            won.some((item) => item.currency !== "USD") ? (
              <span className="text-xs text-muted">
                About US${Number(spins.data?.totals.usd ?? 0).toFixed(2)} in all
              </span>
            ) : undefined
          }
          loading={spins.isLoading}
        />
        <StatCard
          icon={<Gift />}
          tone="blue"
          label="Spins"
          value={spinCount.toLocaleString("en-GB")}
          loading={spins.isLoading}
        />
        <StatCard
          icon={<Users />}
          tone="green"
          label="Customers started"
          value={(spins.data?.customers ?? 0).toLocaleString("en-GB")}
          loading={spins.isLoading}
        />
        {(spins.data?.exchanged ?? []).map((item) => (
          <StatCard
            key={`exchanged-${item.currency}`}
            icon={<ArrowRightLeft />}
            tone="pink"
            label={`Moved to ${item.currency} wallets`}
            value={formatMoney(item.amount, item.currency)}
            footer={
              <span className="text-xs text-muted">
                {item.exchanges.toLocaleString("en-GB")}{" "}
                {item.exchanges === 1 ? "exchange" : "exchanges"}
              </span>
            }
          />
        ))}
      </div>
      <CustomerProgress mode={mode} customer={customer} editable={editable} />
      <Card className="mt-4">
        <CardHeader title="Latest spins" />
        <DataTable
          columns={columns}
          rows={spins.data?.data}
          rowKey={(spin) => spin.id}
          loading={spins.isLoading}
          error={spins.error ? errorMessage(spins.error) : null}
          onRetry={spins.refetch}
          empty="No spins yet."
        />
      </Card>
    </AdminShell>
  );
}
