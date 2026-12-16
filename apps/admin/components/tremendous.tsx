"use client";

import { Badge, type Tone } from "@bitocard/admin-ui";
import { type TremendousPayout, tremendousStateLabel } from "@bitocard/api-client/admin";

/** One badge for a Tremendous payout: where it stands, from its status and its email together. */
export function TremendousState({ payout }: { payout: Pick<TremendousPayout, "status" | "delivery_status" | "unsettled"> }) {
  const label = tremendousStateLabel(payout);
  const tone: Tone =
    payout.delivery_status === "CANCELED" || payout.status === "failed"
      ? "grey"
      : payout.status === "paid"
        ? payout.delivery_status === "FAILED"
          ? "red"
          : payout.delivery_status === "SUCCEEDED"
            ? "green"
            : "blue"
        : payout.unsettled
          ? "red"
          : "amber";
  return <Badge tone={tone}>{label}</Badge>;
}

/** US cents as dollars. */
export const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);

/** The live balance in its currency (whole units). */
export const units = (amount: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
