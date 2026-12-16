"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { CreditCard, Plus } from "lucide-react";
import { ActionDialog, Button, Card, CardHeader, DataTable, errorMessage, Field, formatDateTime, Input, KeyValue, Notice, PageHeader, QueryView, Skeleton } from "@bitocard/admin-ui";
import { type BusinessCard, type BusinessCardQuote, useBusinessCardProgramQuery, useBusinessCardsQuery, useCreateBusinessCardMutation, useEnrolBusinessCardsMutation, useQuoteBusinessCardMutation } from "@bitocard/api-client/reseller";
import { formatMoney } from "@bitocard/admin-ui";
import { ShqShell } from "@/components/shq-shell";
import { can, useReseller } from "@/components/reseller";
import { BusinessCardState, percent, usd } from "@/components/virtual-cards";

/**
 * Wallet > Cards: your business's own US dollar virtual cards, loaded from your withdrawable earnings. Set the business
 * up once, then make cards; each card's page loads, unloads, freezes, closes and shows its details.
 */
export default function BusinessCardsPage() {
  const id = useId();
  const { membership } = useReseller();
  const allowed = can(membership, "admin", "finance", "developer", "support");
  const writer = can(membership, "admin", "finance");
  const program = useBusinessCardProgramQuery(undefined, { skip: !allowed });
  const cards = useBusinessCardsQuery(undefined, { skip: !allowed });
  const [enrol, enrolState] = useEnrolBusinessCardsMutation();
  const [quoteCard, quoteState] = useQuoteBusinessCardMutation();
  const [createCard] = useCreateBusinessCardMutation();
  const [label, setLabel] = useState("");
  const [quote, setQuote] = useState<BusinessCardQuote | null>(null);

  return (
    <ShqShell section="wallet" current="/wallet/cards" crumbs={[{ label: "Wallet", href: "/wallet" }, { label: "Cards" }]}>
      <PageHeader title="Business cards" description="US dollar virtual cards in your business’s name for its own spending, loaded from your withdrawable earnings." />
      {!allowed ? (
        <Notice tone="grey" title="No access">
          Only the owner and admin, finance, developer or support members see your business&rsquo;s cards.
        </Notice>
      ) : (
        <QueryView query={program} loading={<Skeleton className="h-48" />}>
          {data => (
            <>
              {!data.available ? (
                <Notice tone="grey" title="Business cards are not open to you yet">
                  {data.reason_text ?? "Business cards are not available right now."}
                </Notice>
              ) : null}
              {data.program ? (
                <Card>
                  <CardHeader title="BitoCard’s fees" />
                  <div className="p-5 sm:p-6">
                    <KeyValue
                      items={[
                        { label: "Making a card", value: usd(data.program.fees.creation) },
                        { label: "Each load", value: `${percent(data.program.fees.funding_bps)} (at least ${usd(data.program.fees.funding_min)})` },
                        { label: "Moving money off", value: data.program.fees.unload ? usd(data.program.fees.unload) : "Free" },
                        { label: "Most on a card", value: usd(data.program.max_balance) },
                        { label: "Cards you can still make", value: String(data.cards_left) },
                      ]}
                    />
                  </div>
                </Card>
              ) : null}

              {data.available && (!data.cardholder || data.cardholder.status !== "approved") ? (
                <Card>
                  <CardHeader title="Set up your business for cards" />
                  <div className="space-y-4 p-5 sm:p-6">
                    {data.cardholder?.status === "pending" ? <Notice tone="blue">Our card partner is checking your business. This usually takes a few minutes.</Notice> : null}
                    {data.cardholder?.status === "rejected" || data.cardholder?.status === "suspended" ? <Notice tone="red">{data.cardholder.status_reason ?? "Your business could not be set up for cards."}</Notice> : null}
                    <p className="text-sm text-muted">Your business’s verified name, registration number, address, email and phone are shared with our card partner to set it up for cards.</p>
                    {enrolState.error ? <Notice tone="red">{errorMessage(enrolState.error)}</Notice> : null}
                    {writer ? (
                      <Button type="button" loading={enrolState.isLoading} onClick={() => enrol()}>
                        I agree, set up my business
                      </Button>
                    ) : null}
                  </div>
                </Card>
              ) : null}

              {data.available && data.cardholder?.status === "approved" && writer ? (
                <Card>
                  <CardHeader title="Make a card" />
                  <form
                    className="space-y-4 p-5 sm:p-6"
                    onSubmit={async event => {
                      event.preventDefault();
                      const answer = await quoteCard({ label: label.trim() || undefined }).unwrap().catch(() => null);
                      if (answer) setQuote(answer);
                    }}
                  >
                    <Field label="Name for the card (only you see it)" htmlFor={`${id}-label`}>
                      <Input id={`${id}-label`} maxLength={40} placeholder="Ads" value={label} onChange={event => setLabel(event.target.value)} />
                    </Field>
                    {quoteState.error ? <Notice tone="red">{errorMessage(quoteState.error)}</Notice> : null}
                    <Button type="submit" icon={<Plus className="size-4" aria-hidden />} loading={quoteState.isLoading} disabled={data.cards_left < 1}>
                      See the fee
                    </Button>
                  </form>
                </Card>
              ) : null}

              <Card>
                <DataTable<BusinessCard>
                  caption="Your cards"
                  rows={cards.data?.data ?? []}
                  rowKey={row => row.id}
                  empty={cards.isLoading ? "Loading…" : "No cards yet."}
                  columns={[
                    {
                      key: "card",
                      header: "Card",
                      cell: row => (
                        <Link href={`/wallet/cards/${row.id}`} className="inline-flex items-center gap-2 font-semibold text-ink underline">
                          <CreditCard className="size-4" aria-hidden />
                          {`•••• ${row.last4 ?? "····"}`}
                          {row.label ? <span className="font-normal text-muted">{row.label}</span> : null}
                        </Link>
                      ),
                    },
                    { key: "status", header: "Status", cell: row => <BusinessCardState card={row} /> },
                    { key: "balance", header: "Balance", cell: row => <span className="whitespace-nowrap">{usd(row.balance)}</span> },
                    { key: "made", header: "Made", hideOnMobile: true, cell: row => <span className="whitespace-nowrap text-muted">{formatDateTime(row.created_at)}</span> },
                  ]}
                />
              </Card>

              <ActionDialog
                open={quote !== null}
                onClose={() => setQuote(null)}
                title="Make this card?"
                description={quote ? `${usd(quote.fee)} from your earnings: ${formatMoney(quote.wallet.amount, quote.wallet.currency)}` : undefined}
                confirmLabel="Make the card"
                requireReason={false}
                onConfirm={async () => {
                  if (!quote) return;
                  await createCard({ label: label.trim() || undefined, expected_amount: quote.wallet.amount }).unwrap();
                  setLabel("");
                }}
              >
                <p className="text-sm text-muted">The fee comes back if our card partner cannot make the card.</p>
              </ActionDialog>
            </>
          )}
        </QueryView>
      )}
    </ShqShell>
  );
}
