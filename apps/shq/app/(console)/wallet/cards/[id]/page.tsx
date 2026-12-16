"use client";

import { useEffect, useId, useState } from "react";
import { useParams } from "next/navigation";
import { Eye, Snowflake, XCircle } from "lucide-react";
import { ActionDialog, Button, Card, CardHeader, DataTable, errorMessage, Field, formatDateTime, formatMoney, KeyValue, Notice, PageHeader, QueryView, Skeleton, StatusBadge } from "@bitocard/admin-ui";
import { parseMoney } from "@bitocard/api-client/money";
import {
  type BusinessCardLoadQuote,
  type BusinessCardMovement,
  type BusinessCardReveal,
  type BusinessCardTransaction,
  type BusinessCardUnloadQuote,
  useBusinessCardActivityQuery,
  useBusinessCardQuery,
  useFreezeBusinessCardMutation,
  useFundBusinessCardMutation,
  useRevealBusinessCardMutation,
  useSimulateBusinessCardMutation,
  useTerminateBusinessCardMutation,
  useUnloadBusinessCardMutation,
} from "@bitocard/api-client/reseller";
import { MoneyField } from "@/components/money-field";
import { ShqShell } from "@/components/shq-shell";
import { can, useReseller } from "@/components/reseller";
import { BusinessCardState, usd } from "@/components/virtual-cards";

const activityLabel: Record<string, string> = {
  fund: "Loaded",
  unload: "Moved to earnings",
  termination_refund: "Balance returned on closing",
  authorisation: "Payment",
  settlement: "Payment settled",
  reversal: "Payment reversed",
  refund: "Refund",
  decline: "Declined",
  fee: "Card partner's fee",
};

type Quote = { kind: "fund"; quote: BusinessCardLoadQuote } | { kind: "unload"; quote: BusinessCardUnloadQuote };

/** Details shown for a minute, then hidden. */
function Revealed({ reveal, onDone }: { reveal: BusinessCardReveal; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, 60_000);
    return () => clearTimeout(timer);
  }, [onDone]);
  if (reveal.kind === "secure_view_url" && reveal.url) {
    return (
      <Notice tone="blue" title="Card details">
        <a href={reveal.url} target="_blank" rel="noreferrer noopener" className="font-semibold underline">
          Open the card’s details
        </a>{" "}
        (the link works for a short time).
      </Notice>
    );
  }
  return (
    <Notice tone="amber" title="Sandbox card details (made up)">
      <span className="font-mono">{`${reveal.number ?? ""}  ${String(reveal.exp_month ?? "").padStart(2, "0")}/${String(reveal.exp_year ?? "").slice(-2)}  CVV ${reveal.cvv ?? ""}`}</span>
    </Notice>
  );
}

/** One of your business's cards: balance, loads and unloads from earnings, freezing, closing, details and activity. */
export default function BusinessCardPage() {
  const { id } = useParams<{ id: string }>();
  const fieldId = useId();
  const { membership, mode } = useReseller();
  const allowed = can(membership, "admin", "finance", "developer", "support");
  const writer = can(membership, "admin", "finance");
  const query = useBusinessCardQuery(id, { skip: !allowed, pollingInterval: 0 });
  const activity = useBusinessCardActivityQuery(id, { skip: !allowed });
  const [fund] = useFundBusinessCardMutation();
  const [unload] = useUnloadBusinessCardMutation();
  const [freeze, freezeState] = useFreezeBusinessCardMutation();
  const [terminate] = useTerminateBusinessCardMutation();
  const [revealCard, revealState] = useRevealBusinessCardMutation();
  const [simulate, simulateState] = useSimulateBusinessCardMutation();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [closing, setClosing] = useState(false);
  const [reveal, setReveal] = useState<BusinessCardReveal | null>(null);
  const card = query.data;
  const title = card ? `Card •••• ${card.last4 ?? "····"}` : "Card";

  async function ask(kind: "fund" | "unload") {
    setError(null);
    const cents = parseMoney(amount, "USD");
    if (!cents) return setError("Enter an amount in US dollars.");
    try {
      const answer = await (kind === "fund" ? fund({ id, amount: cents, preview: true }) : unload({ id, amount: cents, preview: true })).unwrap();
      setQuote(kind === "fund" ? { kind, quote: answer as BusinessCardLoadQuote } : { kind, quote: answer as BusinessCardUnloadQuote });
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <ShqShell section="wallet" current="/wallet/cards" crumbs={[{ label: "Wallet", href: "/wallet" }, { label: "Cards", href: "/wallet/cards" }, { label: title }]}>
      <PageHeader title={title} description="Your business’s card. Its number, CVV and expiry date are shown only here, when you ask." />
      {!allowed ? (
        <Notice tone="grey" title="No access">
          Only the owner and admin, finance, developer or support members see your business&rsquo;s cards.
        </Notice>
      ) : (
        <QueryView query={query} loading={<Skeleton className="h-64" />}>
          {card => {
            const open = card.status === "active" || card.status === "frozen";
            return (
              <>
                {card.status === "frozen" && card.frozen_by === "bitocard" ? <Notice tone="red" title="BitoCard froze this card">{card.status_reason ?? "Contact BitoCard support."}</Notice> : null}
                {reveal ? <Revealed reveal={reveal} onDone={() => setReveal(null)} /> : null}
                <Card>
                  <CardHeader title="The card" actions={<BusinessCardState card={card} />} />
                  <div className="space-y-4 p-5 sm:p-6">
                    <KeyValue
                      items={[
                        { label: "Balance", value: <span className="font-semibold">{usd(card.balance)}</span> },
                        { label: "Held by payments", value: usd(card.pending) },
                        ...(card.loading ? [{ label: "Loading", value: usd(card.loading) }] : []),
                        ...(card.label ? [{ label: "Name", value: card.label }] : []),
                        { label: "Made", value: formatDateTime(card.created_at) },
                        ...(card.terminated_at ? [{ label: "Closed", value: formatDateTime(card.terminated_at) }] : []),
                      ]}
                    />
                    {writer && open ? (
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="secondary" icon={<Eye className="size-4" aria-hidden />} loading={revealState.isLoading} onClick={async () => setReveal(await revealCard(card.id).unwrap().catch(() => null))}>
                          Show details
                        </Button>
                        {card.frozen_by !== "bitocard" ? (
                          <Button type="button" variant="secondary" icon={<Snowflake className="size-4" aria-hidden />} loading={freezeState.isLoading} onClick={() => freeze({ id: card.id, frozen: card.status !== "frozen" })}>
                            {card.status === "frozen" ? "Unfreeze" : "Freeze"}
                          </Button>
                        ) : null}
                        <Button type="button" variant="ghost" icon={<XCircle className="size-4" aria-hidden />} onClick={() => setClosing(true)}>
                          Close card
                        </Button>
                      </div>
                    ) : null}
                    {revealState.error ? <Notice tone="red">{errorMessage(revealState.error)}</Notice> : null}
                    {freezeState.error ? <Notice tone="red">{errorMessage(freezeState.error)}</Notice> : null}
                  </div>
                </Card>

                {writer && open && card.frozen_by !== "bitocard" ? (
                  <Card>
                    <CardHeader title="Move money" />
                    <div className="space-y-4 p-5 sm:p-6">
                      <p className="text-sm text-muted">Loads come from your withdrawable earnings; money moved off goes back to them.</p>
                      <Field label="Amount (US dollars)" htmlFor={`${fieldId}-amount`} error={error ?? undefined}>
                        <MoneyField id={`${fieldId}-amount`} currency="USD" placeholder="50" value={amount} onValueChange={setAmount} />
                      </Field>
                      <div className="flex flex-wrap gap-2">
                        {card.status === "active" ? (
                          <Button type="button" onClick={() => ask("fund")}>
                            Load card
                          </Button>
                        ) : null}
                        <Button type="button" variant="secondary" onClick={() => ask("unload")}>
                          Move to earnings
                        </Button>
                      </div>
                    </div>
                  </Card>
                ) : null}

                {writer && mode === "test" && card.status === "active" ? (
                  <Card>
                    <CardHeader title="Sandbox" />
                    <div className="flex flex-wrap gap-2 p-5 sm:p-6">
                      <Button type="button" variant="secondary" loading={simulateState.isLoading} onClick={() => simulate({ id: card.id, kind: "purchase", amount: 1_200 })}>
                        Simulate a $12 payment
                      </Button>
                      <Button type="button" variant="ghost" loading={simulateState.isLoading} onClick={() => simulate({ id: card.id, kind: "decline", amount: 500 })}>
                        Simulate a decline
                      </Button>
                      {simulateState.error ? <Notice tone="red">{errorMessage(simulateState.error)}</Notice> : null}
                    </div>
                  </Card>
                ) : null}

                <Card>
                  <DataTable<BusinessCardMovement | BusinessCardTransaction>
                    caption="Loads, unloads and payments"
                    rows={activity.data?.data ?? []}
                    rowKey={row => row.id}
                    empty="Nothing on this card yet."
                    columns={[
                      { key: "what", header: "What", cell: row => <span className="font-semibold text-ink">{activityLabel[row.kind] ?? row.kind}</span> },
                      { key: "where", header: "Where", hideOnMobile: true, cell: row => <span className="text-muted">{row.object === "card_transaction" ? (row.merchant.name ?? "—") : "—"}</span> },
                      { key: "amount", header: "Amount", cell: row => <span className="whitespace-nowrap">{usd(row.amount)}</span> },
                      { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
                      { key: "when", header: "When", hideOnMobile: true, cell: row => <span className="whitespace-nowrap text-muted">{formatDateTime(row.created_at)}</span> },
                    ]}
                  />
                </Card>

                <ActionDialog
                  open={quote !== null}
                  onClose={() => setQuote(null)}
                  title={quote?.kind === "fund" ? "Load this card?" : "Move this money to your earnings?"}
                  description={
                    quote?.kind === "fund"
                      ? `${usd(quote.quote.amount)} onto the card plus ${usd(quote.quote.fee)} fee: ${formatMoney(quote.quote.wallet.amount, quote.quote.wallet.currency)} from your earnings`
                      : quote
                        ? `${usd(quote.quote.amount)} off the card: ${formatMoney(quote.quote.wallet.amount, quote.quote.wallet.currency)} into your earnings`
                        : undefined
                  }
                  confirmLabel={quote?.kind === "fund" ? "Load" : "Move"}
                  requireReason={false}
                  onConfirm={async () => {
                    if (!quote) return;
                    const body = { id: card.id, amount: quote.quote.amount, currency: quote.quote.wallet.currency, expected_amount: quote.quote.wallet.amount };
                    await (quote.kind === "fund" ? fund(body) : unload(body)).unwrap();
                    setAmount("");
                  }}
                />
                <ActionDialog
                  open={closing}
                  onClose={() => setClosing(false)}
                  title="Close this card for good?"
                  description="Its balance goes back to your US dollar earnings once no payment is waiting. This cannot be undone."
                  confirmLabel="Close card"
                  requireReason={false}
                  onConfirm={async () => {
                    await terminate(card.id).unwrap();
                  }}
                />
              </>
            );
          }}
        </QueryView>
      )}
    </ShqShell>
  );
}
