import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { formatFace, type StoreCheckout, type StoreList } from "@bitocard/api-client/storefront";
import { StatusPill } from "@/components/store/order-status";
import { ReceiptLink } from "@/components/store/receipt-link";
import { orderHasReceipt, orderReceiptLabel } from "@/lib/receipts";
import { query } from "@/lib/api";
import { customerApi } from "@/lib/customer";

export const metadata: Metadata = { title: "Orders" };

/** The groups are the API's (`?show=`), so every page of a filter is full and "Older orders" pages within it. */
const filters = {
  all: { label: "All" },
  progress: { label: "On the way" },
  delivered: { label: "Delivered" },
  refunded: { label: "Refunded" },
} as const;
type Filter = keyof typeof filters;

const date = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** The customer's orders, newest first, 50 a page, filtered by where they are. */
export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ show?: string; after?: string }> }) {
  const { show, after } = await searchParams;
  const filter: Filter = show && show in filters ? (show as Filter) : "all";
  const group = filter === "all" ? undefined : filter;
  const result = await customerApi<StoreList<StoreCheckout>>("GET", `/v1/store/checkouts${query({ limit: 50, starting_after: after, show: group })}`);
  const orders = result.ok ? result.data.data : [];
  const last = orders.at(-1);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-3xl font-extrabold tracking-tight">Orders</h1>
        {/* On desktop the sub rail lists the filters, the disputes and the gift cards sold. */}
        <span className="flex gap-4 lg:hidden">
          <Link href="/account/sold" className="text-sm font-semibold text-brand-500 hover:underline">
            Sold gift cards
          </Link>
          <Link href="/account/disputes" className="text-sm font-semibold text-brand-500 hover:underline">
            Your disputes
          </Link>
        </span>
      </div>

      {!result.ok ? (
        <p className="rounded-3xl bg-red-50 p-5 text-red-800">{result.message}</p>
      ) : orders.length === 0 ? (
        <p className="rounded-3xl bg-white p-6 text-slate-600 ring-1 ring-slate-200/70">
          {filter === "all" ? "No orders yet." : "No orders here."}{" "}
          <Link href="/account/catalog" className="font-semibold text-azure-500 hover:underline">
            Browse the catalog
          </Link>
        </p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {orders.map(order => (
            <li key={order.id} className="overflow-hidden rounded-3xl bg-white ring-1 ring-slate-200/70 transition hover:shadow-md">
              <Link href={`/account/orders/${order.id}`} className="flex items-center gap-3 p-4">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">
                    {order.quantity > 1 ? `${order.quantity} × ` : ""}
                    {order.product.name}
                  </span>
                  <span className="block text-sm text-slate-500">{date(order.created_at)}</span>
                  <span className="mt-1 block font-extrabold">
                    {formatFace(order.amount, order.currency)}
                    {order.mode === "test" ? <span className="ml-2 text-xs font-semibold text-amber-700">Test</span> : null}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-2">
                  <StatusPill status={order.status} />
                  <ChevronRight className="size-4 text-slate-400" aria-hidden="true" />
                </span>
              </Link>
              {orderHasReceipt(order.status) ? (
                <div className="flex justify-end border-t border-slate-100 px-2 py-1">
                  <ReceiptLink kind="orders" id={order.id} variant="compact" label={orderReceiptLabel(order.status)} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {result.ok && result.data.has_more && last ? (
        <Link href={`/account/orders${query({ show: group, after: last.id })}`} className="mx-auto flex min-h-12 w-fit items-center rounded-xl border border-slate-200 bg-white px-5 font-semibold hover:border-slate-300">
          Older orders
        </Link>
      ) : null}
    </div>
  );
}
