"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, PiggyBank, Users, Wallet } from "lucide-react";
import {
  Button,
  Card,
  CardHeader,
  DataTable,
  errorMessage,
  Field,
  formatMoney,
  formatRelative,
  Input,
  Notice,
  PageHeader,
  StatCard,
  Tabs,
} from "@bitocard/admin-ui";
import { type ResellerCard, useHostedCardsQuery, useSetCardFeeMarkupMutation } from "@bitocard/api-client/reseller";
import { ShqShell } from "@/components/shq-shell";
import { can, useReseller } from "@/components/reseller";
import { CardState, closedText, percent, percentToBps, storeReason, usd } from "@/components/virtual-cards";

type Show = "all" | "open" | "frozen" | "terminated";

/**
 * Virtual cards on your stores: US dollar cards your customers get from their store wallet. BitoCard issues them and
 * handles the card partner; you see your customers' cards (never their numbers), set your markup on BitoCard's card
 * fees, and earn it once each fee is final, after the payout hold. You answer your customers first.
 */
export default function VirtualCardsPage() {
  const { membership, mode } = useReseller();
  const allowed = can(membership, "admin", "finance", "support");
  const owner = can(membership, "admin");
  const router = useRouter();
  const [show, setShow] = useState<Show>("all");
  const [search, setSearch] = useState("");
  const q = search.trim();
  const query = useHostedCardsQuery({ status: show === "all" ? undefined : show, q: q || undefined }, { skip: !allowed });
  const data = query.data;

  return (
    <ShqShell section="orders" current="/virtual-cards" crumbs={[{ label: "Orders", href: "/orders" }, { label: "Virtual cards" }]}>
      <PageHeader
        title="Virtual cards"
        description={
          mode === "test"
            ? "Sandbox cards. Nothing here is real."
            : "US dollar cards your customers get on your stores, loaded from their wallet. You never see card numbers; you answer your customers first and BitoCard handles the card partner."
        }
      />
      {!allowed ? (
        <Notice tone="grey" title="No access">
          Only the owner and admin, finance or support members see your customers&rsquo; cards.
        </Notice>
      ) : (
        <>
          {data && !data.available ? (
            <Notice tone="grey" title="Your stores do not offer cards yet">
              {closedText[data.reason ?? ""] ?? closedText.not_enabled}
            </Notice>
          ) : null}
          {data?.available && data.stores.some(store => !store.offered) ? (
            <Notice tone="amber" title="Some stores do not offer cards">
              {data.stores
                .filter(store => !store.offered)
                .map(store => `${store.name}: ${storeReason[store.reason ?? ""] ?? "Not offered"}`)
                .join(". ")}
              .
            </Notice>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Open cards" value={data?.totals.open_cards ?? 0} icon={<CreditCard className="size-5" aria-hidden />} loading={query.isLoading} />
            <StatCard label="Cardholders" value={data?.totals.cardholders ?? 0} icon={<Users className="size-5" aria-hidden />} tone="blue" loading={query.isLoading} />
            <StatCard label="On their cards" value={usd(data?.totals.on_cards ?? 0)} icon={<Wallet className="size-5" aria-hidden />} tone="amber" loading={query.isLoading} />
            <StatCard
              label="You earned"
              value={data?.earned.length ? data.earned.map(row => formatMoney(row.held + row.released, row.currency)).join(" + ") : "—"}
              icon={<PiggyBank className="size-5" aria-hidden />}
              tone="green"
              loading={query.isLoading}
              footer={data?.earned.some(row => row.held > 0) ? `${data.earned.map(row => formatMoney(row.held, row.currency)).join(" + ")} in the payout hold` : undefined}
            />
          </div>

          {data ? <MarkupCard data={data} canChange={owner} /> : null}

          <Tabs
            label="Cards"
            value={show}
            onChange={setShow}
            items={[
              { value: "all", label: "All" },
              { value: "open", label: "Open" },
              { value: "frozen", label: "Frozen" },
              { value: "terminated", label: "Closed" },
            ]}
          />
          <Card>
            <DataTable<ResellerCard>
              caption="Your customers’ cards"
              rows={query.isLoading ? undefined : data?.cards}
              loading={query.isLoading}
              error={query.error ? errorMessage(query.error) : null}
              onRetry={query.refetch}
              onSearch={setSearch}
              rowKey={row => row.id}
              onRowClick={row => router.push(`/virtual-cards/${row.id}`)}
              empty={q ? "No card matches." : "No cards yet."}
              columns={[
                { key: "card", header: "Card", cell: row => <span className="font-semibold text-ink">{`•••• ${row.last4 ?? "····"}${row.label ? ` · ${row.label}` : ""}`}</span> },
                { key: "customer", header: "Customer", hideOnMobile: true, cell: row => <span className="break-words text-muted">{row.customer ? (row.customer.name ?? row.customer.email) : "—"}</span> },
                { key: "status", header: "Status", cell: row => <CardState card={row} /> },
                { key: "balance", header: "Balance", cell: row => <span className="whitespace-nowrap">{usd(row.balance)}</span> },
                { key: "earned", header: "You earned", cell: row => <span className="whitespace-nowrap font-semibold text-green-700">{usd(row.markup_earned)}</span> },
                { key: "disputes", header: "Disputes", hideOnMobile: true, cell: row => (row.open_disputes ? <span className="font-semibold text-red-700">{`${row.open_disputes} open`}</span> : <span className="text-muted">—</span>) },
                { key: "when", header: "Made", hideOnMobile: true, cell: row => <span className="whitespace-nowrap text-muted">{formatRelative(row.created_at)}</span> },
              ]}
            />
          </Card>
        </>
      )}
    </ShqShell>
  );
}

/** Your markup on BitoCard's card fees, and what your customers pay with it. */
function MarkupCard({ data, canChange }: { data: NonNullable<ReturnType<typeof useHostedCardsQuery>["data"]>; canChange: boolean }) {
  const id = useId();
  const [value, setValue] = useState(String(data.markup.markup_bps / 100));
  const [problem, setProblem] = useState<string | null>(null);
  const [save, saving] = useSetCardFeeMarkupMutation();
  const fees = data.fees;
  const rows = fees
    ? [
        { label: "Making a card", bitocard: usd(fees.bitocard.creation), customers: usd(fees.customers.creation) },
        { label: "Loading a card", bitocard: `${percent(fees.bitocard.funding_bps)} (at least ${usd(fees.bitocard.funding_min)})`, customers: `${percent(fees.customers.funding_bps)} (at least ${usd(fees.customers.funding_min)})` },
        { label: "Moving money off", bitocard: usd(fees.bitocard.unload), customers: usd(fees.customers.unload) },
      ]
    : [];

  return (
    <Card>
      <CardHeader
        title={`Your markup: ${percent(data.markup.effective_bps)} on BitoCard’s card fees`}
        description={`Added to each fee your customers pay, at most ${percent(data.markup.cap_bps)} (your market’s cap). Your part reaches your earnings once each fee is final, after the payout hold.`}
      />
      <div className="space-y-5 p-5 sm:p-6">
        {rows.length ? (
          <DataTable
            caption="Card fees"
            searchable={false}
            rows={rows}
            rowKey={row => row.label}
            columns={[
              { key: "fee", header: "Fee", cell: row => <span className="font-semibold text-ink">{row.label}</span> },
              { key: "bitocard", header: "BitoCard’s fee to you", cell: row => <span>{row.bitocard}</span> },
              { key: "customers", header: "Your customers pay", cell: row => <span className="font-semibold">{row.customers}</span> },
            ]}
          />
        ) : (
          <p className="text-sm text-muted">Card fees are not set for your market yet.</p>
        )}
        {canChange ? (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={async event => {
              event.preventDefault();
              const bps = percentToBps(value);
              if (bps === null) return setProblem("Enter a percentage, such as 20 or 12.5.");
              if (bps > data.markup.cap_bps) return setProblem(`At most ${percent(data.markup.cap_bps)}.`);
              setProblem(null);
              try {
                await save({ markup_bps: bps }).unwrap();
              } catch (error) {
                setProblem(errorMessage(error));
              }
            }}
          >
            <div className="w-40">
              <Field label="Markup (%)" htmlFor={`${id}-markup`} error={problem ?? undefined}>
                <Input id={`${id}-markup`} inputMode="decimal" value={value} onChange={event => setValue(event.target.value)} />
              </Field>
            </div>
            <Button type="submit" loading={saving.isLoading}>
              Save markup
            </Button>
          </form>
        ) : null}
      </div>
    </Card>
  );
}
