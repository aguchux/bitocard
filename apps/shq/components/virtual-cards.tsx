"use client";

import { Badge, formatMoney, type Tone } from "@bitocard/admin-ui";
import type { ResellerCard } from "@bitocard/api-client/reseller";

/** Where a customer's card stands, and who froze it. */
export function cardStateLabel(card: Pick<ResellerCard, "status" | "frozen_by">) {
  if (card.status === "frozen") return card.frozen_by === "bitocard" ? "Frozen by BitoCard" : "Frozen by the customer";
  return { creating: "Being made", active: "Active", terminating: "Closing", terminated: "Closed", failed: "Not made" }[card.status];
}

export function CardState({ card }: { card: Pick<ResellerCard, "status" | "frozen_by"> }) {
  const tone: Tone = card.status === "active" ? "green" : card.status === "frozen" ? (card.frozen_by === "bitocard" ? "red" : "amber") : card.status === "creating" || card.status === "terminating" ? "blue" : "grey";
  return <Badge tone={tone}>{cardStateLabel(card)}</Badge>;
}

/** US cents as dollars. */
export const usd = (cents: number) => formatMoney(cents, "USD");

/** Basis points as a percentage ("150" → "1.5%"). */
export const percent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;

/** A percentage typed in a form ("12.5") as basis points, or null when it is not one (two decimals at most). */
export function percentToBps(text: string): number | null {
  const clean = text.replace(/[%\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/** Why cards are not offered on the reseller's stores, in their words. */
export const closedText: Record<string, string> = {
  not_enabled: "BitoCard has not opened virtual cards for your stores yet.",
  not_verified: "Finish your identity check and BitoCard's activation first: live cards need a verified account.",
  no_country: "Choose your business country first.",
};

/** Why one store does not offer cards. */
export const storeReason: Record<string, string> = {
  not_published: "Not published",
  wallets_off: "Your own payment gateway collects its payments, so its customers have no BitoCard wallet to load cards from",
};

/** Where one of your business's cards stands. */
export function businessCardStateLabel(card: { status: ResellerCard["status"]; frozen_by: "you" | "bitocard" | null }) {
  if (card.status === "frozen") return card.frozen_by === "bitocard" ? "Frozen by BitoCard" : "Frozen by you";
  return cardStateLabel({ status: card.status, frozen_by: null });
}

export function BusinessCardState({ card }: { card: { status: ResellerCard["status"]; frozen_by: "you" | "bitocard" | null } }) {
  const tone: Tone = card.status === "active" ? "green" : card.status === "frozen" ? (card.frozen_by === "bitocard" ? "red" : "amber") : card.status === "creating" || card.status === "terminating" ? "blue" : "grey";
  return <Badge tone={tone}>{businessCardStateLabel(card)}</Badge>;
}
