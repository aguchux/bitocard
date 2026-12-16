"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Card, CardHeader, DataTable, formatDateTime, KeyValue, Notice, PageHeader, QueryView, Skeleton, StatusBadge } from "@bitocard/admin-ui";
import { type ResellerCardActivity, type ResellerCardDispute, useHostedCardQuery } from "@bitocard/api-client/reseller";
import { ShqShell } from "@/components/shq-shell";
import { can, useReseller } from "@/components/reseller";
import { CardState, usd } from "@/components/virtual-cards";

const activityLabel: Record<string, string> = {
  fund: "Loaded",
  unload: "Moved to a wallet",
  termination_refund: "Balance returned on closing",
  authorisation: "Payment",
  settlement: "Payment settled",
  reversal: "Payment reversed",
  refund: "Refund",
  decline: "Declined",
  fee: "Card partner's fee",
};

/**
 * One of your customers' cards: where it stands, its balance, what it earned you, its loads, unloads and payments, and
 * the customer's disputes. Never the card number or expiry date: only the customer sees those.
 */
export default function VirtualCardPage() {
  const { id } = useParams<{ id: string }>();
  const { membership } = useReseller();
  const allowed = can(membership, "admin", "finance", "support");
  const query = useHostedCardQuery(id, { skip: !allowed });
  const card = query.data;
  const title = card ? `Card •••• ${card.last4 ?? "····"}` : "Card";

  return (
    <ShqShell section="orders" current="/virtual-cards" crumbs={[{ label: "Orders", href: "/orders" }, { label: "Virtual cards", href: "/virtual-cards" }, { label: title }]}>
      <PageHeader title={title} description="Your customer’s card. Their card number and expiry date are only ever shown to them." />
      {!allowed ? (
        <Notice tone="grey" title="No access">
          Only the owner and admin, finance or support members see your customers&rsquo; cards.
        </Notice>
      ) : (
        <QueryView query={query} loading={<Skeleton className="h-64" />}>
          {card => (
            <>
              {card.status === "frozen" && card.frozen_by === "bitocard" ? (
                <Notice tone="red" title="BitoCard froze this card">
                  {card.status_reason ?? "BitoCard froze it to protect your customer. Contact BitoCard support before telling them more."}
                </Notice>
              ) : null}
              <Card>
                <CardHeader title="The card" actions={<CardState card={card} />} />
                <div className="p-5 sm:p-6">
                  <KeyValue
                    items={[
                      { label: "Customer", value: card.customer ? `${card.customer.name ?? ""} ${card.customer.email}`.trim() : "—" },
                      { label: "Store", value: card.store?.name ?? "—" },
                      { label: "Balance", value: usd(card.balance) },
                      { label: "Held by payments", value: usd(card.pending) },
                      { label: "You earned", value: <span className="font-semibold text-green-700">{usd(card.markup_earned)}</span> },
                      { label: "Made", value: formatDateTime(card.created_at) },
                      ...(card.terminated_at ? [{ label: "Closed", value: formatDateTime(card.terminated_at) }] : []),
                      ...(card.label ? [{ label: "Customer’s name for it", value: card.label }] : []),
                    ]}
                  />
                </div>
              </Card>

              {card.disputes.length ? (
                <Card>
                  <DataTable<ResellerCardDispute>
                    caption="Disputes"
                    searchable={false}
                    rows={card.disputes}
                    rowKey={row => row.id}
                    columns={[
                      {
                        key: "dispute",
                        header: "Dispute",
                        cell: row => (
                          <Link href={`/disputes/${row.dispute_id}`} className="font-semibold text-ink underline">
                            {row.dispute_reference ?? "Dispute"}
                          </Link>
                        ),
                      },
                      { key: "reason", header: "Reason", cell: row => <span>{row.reason_label}</span> },
                      { key: "amount", header: "Amount", cell: row => <span className="whitespace-nowrap">{usd(row.amount)}</span> },
                      { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
                    ]}
                  />
                </Card>
              ) : null}

              <Card>
                <DataTable<ResellerCardActivity>
                  caption="Loads, unloads and payments"
                  rows={card.activity}
                  rowKey={row => row.id}
                  empty="Nothing on this card yet."
                  columns={[
                    { key: "what", header: "What", cell: row => <span className="font-semibold text-ink">{activityLabel[row.kind] ?? row.kind}</span> },
                    { key: "merchant", header: "Where", hideOnMobile: true, cell: row => <span className="text-muted">{row.merchant?.name ?? "—"}</span> },
                    { key: "amount", header: "Amount", cell: row => <span className="whitespace-nowrap">{usd(row.amount)}</span> },
                    { key: "fee", header: "Fee", hideOnMobile: true, cell: row => <span className="whitespace-nowrap text-muted">{row.fee ? usd(row.fee) : "—"}</span> },
                    { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} /> },
                    { key: "when", header: "When", hideOnMobile: true, cell: row => <span className="whitespace-nowrap text-muted">{formatDateTime(row.created_at)}</span> },
                  ]}
                />
              </Card>
            </>
          )}
        </QueryView>
      )}
    </ShqShell>
  );
}
