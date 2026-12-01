"use client";

import { useState } from "react";
import Link from "next/link";
import { ActionDialog, Button, Card, DataTable, errorMessage, formatMoney, formatRelative, Notice, PageHeader, StatusBadge, Tabs } from "@bitocard/admin-ui";
import { type ResellerGift, useCancelResellerGiftMutation, useResellerGiftsQuery } from "@bitocard/api-client/reseller";
import { ShqShell } from "@/components/shq-shell";
import { can, useReseller } from "@/components/reseller";
import { CopyButton } from "../developers/developer-parts";

const statusLabel: Record<ResellerGift["status"], string> = {
  open: "Waiting to be claimed",
  claiming: "Being sent",
  claimed: "Claimed",
  failed: "Not delivered",
  expired: "Expired",
  cancelled: "Cancelled",
};

const kindLabel: Record<ResellerGift["kind"], string> = { airtime: "Airtime", data: "Data", gift_card: "Gift card" };

/** What a gift is, in a few words: "₦2,000 MTN airtime", "MTN 1GB 30 days", "$25 Amazon US". */
function giftWhat(gift: Pick<ResellerGift, "kind" | "network" | "product_name" | "face_value" | "face_currency">) {
  const value = formatMoney(gift.face_value, gift.face_currency);
  if (gift.kind === "airtime") return `${value} ${gift.network ? `${gift.network.toUpperCase()} ` : "any network "}airtime`;
  if (gift.kind === "data") return gift.product_name ?? "Data";
  return `${value} ${gift.product_name ?? "gift card"}`;
}

/**
 * Gifts sold through you: those your own systems made through the API (held from your wallet, with their link, which
 * you can copy or cancel while open) and those your store customers sent (no link: it is theirs).
 */
export default function GiftsPage() {
  const { membership, mode } = useReseller();
  const allowed = can(membership, "admin", "developer", "finance", "support");
  const canCancel = can(membership, "admin", "developer");
  const [source, setSource] = useState<"all" | "api" | "store">("all");
  const query = useResellerGiftsQuery(source === "all" ? undefined : { source }, { skip: !allowed });
  const [cancel] = useCancelResellerGiftMutation();
  const [cancelling, setCancelling] = useState<ResellerGift | null>(null);

  return (
    <ShqShell section="orders" current="/gifts" crumbs={[{ label: "Orders", href: "/orders" }, { label: "Gifts" }]}>
      <PageHeader
        title="Gifts"
        description={
          mode === "test"
            ? "Sandbox gifts. Nothing here is real."
            : "Airtime, data and gift cards given by a link. Your own (made through the API) hold their cost from your wallet until they are claimed or end; each claim is an order."
        }
        actions={
          <Tabs
            variant="pills"
            label="Show"
            value={source}
            onChange={value => setSource(value as typeof source)}
            items={[
              { value: "all", label: "All" },
              { value: "api", label: "Yours" },
              { value: "store", label: "Your customers’" },
            ]}
          />
        }
      />
      {!allowed ? (
        <Notice tone="grey" title="No access">
          Only the owner and admin, developer, finance or support members see gifts.
        </Notice>
      ) : (
        <Card>
          <DataTable<ResellerGift>
            caption="Gifts"
            rows={query.isLoading ? undefined : query.data?.data}
            loading={query.isLoading}
            error={query.error ? errorMessage(query.error) : null}
            onRetry={query.refetch}
            rowKey={row => row.id}
            empty="No gifts yet. Your systems make them through the API (POST /v1/gifts); your store customers send them from their account."
            columns={[
              {
                key: "gift",
                header: "Gift",
                cell: row => (
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-semibold text-ink">{giftWhat(row)}</p>
                    <p className="text-sm text-muted">{`${row.number} · ${kindLabel[row.kind]} · from ${row.sender_name}`}</p>
                  </div>
                ),
              },
              {
                key: "source",
                header: "Made by",
                cell: row => <span className="break-words text-muted">{row.source === "api" ? `Your system${row.customer_reference ? ` (${row.customer_reference})` : ""}` : "A store customer"}</span>,
                hideOnMobile: true,
              },
              { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} label={statusLabel[row.status]} /> },
              {
                key: "claimed",
                header: "Claimed by",
                cell: row =>
                  row.claimed_by ? (
                    <span className="break-words">{row.claimed_by.phone ?? row.claimed_by.email}</span>
                  ) : row.order_id ? (
                    <Link href={`/orders/${row.order_id}`} className="font-semibold underline">
                      Its order
                    </Link>
                  ) : (
                    <span className="text-muted">—</span>
                  ),
                hideOnMobile: true,
              },
              { key: "held", header: "Held", cell: row => <span className="whitespace-nowrap">{row.source === "api" && (row.status === "open" || row.status === "claiming") ? formatMoney(row.locked, row.currency) : "—"}</span>, hideOnMobile: true },
              { key: "when", header: "Made", cell: row => <span className="whitespace-nowrap text-muted">{formatRelative(row.created_at)}</span>, hideOnMobile: true },
              {
                key: "actions",
                header: "",
                cell: row =>
                  row.url && row.status === "open" ? (
                    <div className="flex flex-wrap gap-2">
                      <CopyButton value={row.url} label="Copy link" />
                      {canCancel ? (
                        <Button type="button" variant="secondary" size="sm" onClick={() => setCancelling(row)}>
                          Cancel
                        </Button>
                      ) : null}
                    </div>
                  ) : null,
              },
            ]}
          />
        </Card>
      )}
      <ActionDialog
        open={Boolean(cancelling)}
        onClose={() => setCancelling(null)}
        title="Cancel this gift?"
        description={cancelling ? `${giftWhat(cancelling)} (${cancelling.number}): its link stops working at once, and what is held goes back to your wallet.` : undefined}
        confirmLabel="Cancel gift"
        tone="danger"
        requireReason={false}
        onConfirm={async () => {
          if (cancelling) await cancel(cancelling.id).unwrap();
        }}
      />
    </ShqShell>
  );
}
