/**
 * Virtual cards (`/v1/store/cards`) as the API presents them, and the rules the pages share. Safe in client bundles.
 * BitoCard never keeps a full card number: Reveal asks the card partner for a short-lived view after the PIN.
 */
import { formatCurrency } from "@bitocard/api-client/money";

export type CardStatus = "creating" | "active" | "frozen" | "terminating" | "terminated" | "failed";

export type StoreCard = {
  object: "card";
  id: string;
  status: CardStatus;
  status_reason: string | null;
  brand: string;
  last4: string | null;
  exp_month: number | null;
  exp_year: number | null;
  label: string | null;
  currency: string;
  balance: number;
  pending: number;
  loading: number;
  frozen_by: "you" | "bitocard" | null;
  can_freeze: boolean;
  can_unfreeze: boolean;
  can_reveal: boolean;
  can_terminate: boolean;
  can_fund: boolean;
  can_unload: boolean;
  can_archive: boolean;
  archived: boolean;
  created_at: string;
  terminated_at: string | null;
};

export type StoreCardholder = { object: "cardholder"; id: string; status: "pending" | "approved" | "rejected" | "suspended"; status_reason: string | null; can_retry: boolean };

export type StoreCardProgram = {
  object: "card_program";
  mode: "live" | "test";
  brand: string;
  max_cards_per_holder: number;
  min_load: number;
  max_balance: number;
  fees: { creation: number; funding_bps: number; funding_min: number; monthly: number; unload: number };
};

export type StoreCardSummary = {
  object: "card_summary";
  available: boolean;
  reason: string | null;
  reason_text: string | null;
  program: StoreCardProgram | null;
  cardholder: StoreCardholder | null;
  cards: StoreCard[];
  cards_left: number;
  archived_count: number;
};

export type StoreCardActivity =
  | { object: "card_movement"; id: string; kind: "fund" | "unload" | "termination_refund"; status: "pending" | "succeeded" | "failed"; amount: number; fee: number; wallet: { amount: number; currency: string }; failure_reason: string | null; created_at: string }
  | {
      object: "card_transaction";
      id: string;
      kind: "authorisation" | "settlement" | "reversal" | "refund" | "fee" | "decline";
      status: string;
      amount: number;
      merchant: { name: string | null; amount: number | null; currency: string | null };
      decline_reason: string | null;
      created_at: string;
      /** The holder's dispute of this payment, when there is one. */
      dispute?: { id: string; reference: string; status: CardDisputeStatus } | null;
      can_dispute?: boolean;
    };

export type CardDisputeStatus = "open" | "filed" | "won" | "lost";

/** Why a holder disputes a card payment (`/v1/store/cards/:id/transactions/:transaction/dispute`). */
export const cardDisputeReasons = [
  { value: "unrecognised", label: "I don’t recognise this payment" },
  { value: "not_received", label: "I didn’t get what I paid for" },
  { value: "duplicate", label: "I was charged twice" },
  { value: "wrong_amount", label: "I was charged the wrong amount" },
] as const;

/** Where a card payment's dispute stands, in the holder's words. */
export function cardDisputeLabel(status: CardDisputeStatus) {
  return { open: "Disputed: being sent to our card partner", filed: "Disputed: with our card partner", won: "Dispute won: refunded to the card", lost: "Dispute decided: the payment stands" }[status];
}

/** The money quote shown before a card is paid for, loaded or unloaded (minor units). */
export type CardPrice = { amount?: number; fee: number; total?: number; wallet: { amount: number; currency: string }; rate: string | null };

export type CardDetails = { kind: "details"; number: string; cvv: string; exp_month: number; exp_year: number } | { kind: "secure_view_url"; url: string };

export const usd = (cents: number) => formatCurrency(cents, "USD");

/** Where a card stands, in a word or two. */
export function cardStatusLabel(card: Pick<StoreCard, "status" | "frozen_by">) {
  switch (card.status) {
    case "creating":
      return "Being made";
    case "active":
      return "Active";
    case "frozen":
      return card.frozen_by === "bitocard" ? "Frozen by BitoCard" : "Frozen";
    case "terminating":
      return "Closing";
    case "terminated":
      return "Closed";
    default:
      return "Not made";
  }
}

export const cardName = (card: Pick<StoreCard, "label" | "brand">) => card.label?.trim() || `${card.brand.toUpperCase()} virtual card`;

export const cardExpiry = (card: Pick<StoreCard, "exp_month" | "exp_year">) =>
  card.exp_month && card.exp_year ? `${String(card.exp_month).padStart(2, "0")}/${String(card.exp_year % 100).padStart(2, "0")}` : "••/••";

export const groupNumber = (number: string) => number.replace(/\D/g, "").replace(/(\d{4})(?=\d)/g, "$1 ");

/** The funding fee in words: "1.5% (at least $1.00)". */
export function fundingFeeText(program: StoreCardProgram) {
  const { funding_bps: bps, funding_min: min } = program.fees;
  if (!bps && !min) return "Free";
  if (!bps) return usd(min);
  const percent = bps / 100;
  const share = `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0$/, "")}%`;
  return min ? `${share} (at least ${usd(min)})` : share;
}

/** The ID documents the card partner takes in a country. */
export function cardIdTypes(country: string | null | undefined) {
  if (country === "NG")
    return [
      { key: "bvn", label: "BVN" },
      { key: "nin", label: "NIN" },
      { key: "passport", label: "Passport" },
      { key: "drivers_licence", label: "Driver's licence" },
      { key: "voters_card", label: "Voter's card" },
    ];
  return [
    { key: "national_id", label: "National ID" },
    { key: "passport", label: "Passport" },
    { key: "drivers_licence", label: "Driver's licence" },
  ];
}

/** Where to fix why cards are not offered, when the customer can. */
export function cardsFix(reason: string | null): { label: string; href: string } | null {
  if (reason === "customer_verification_required") return { label: "Start the identity check", href: "/account/verification" };
  if (reason === "email_not_verified") return { label: "Confirm your email", href: "/account/verify" };
  if (reason === "country_required") return { label: "Choose your country", href: "/account/profile/details#country" };
  return null;
}

/** One line of a card's activity: what it was, its signed amount and a note. */
export function cardActivityLine(item: StoreCardActivity): { title: string; amount: string; note: string | null; tone: "good" | "bad" | "plain" } {
  if (item.object === "card_movement") {
    const note = item.status === "failed" ? (item.failure_reason ? `Not done: ${item.failure_reason}` : "Not done, nothing was taken") : item.status === "pending" ? "On its way" : null;
    if (item.kind === "fund") return { title: `Added from ${item.wallet.currency} wallet`, amount: `+${usd(item.amount)}`, note, tone: item.status === "failed" ? "plain" : "good" };
    if (item.kind === "unload") return { title: `Moved to ${item.wallet.currency} wallet`, amount: `−${usd(item.amount)}`, note, tone: "plain" };
    return { title: "Balance returned on closing", amount: `−${usd(item.amount)}`, note, tone: "plain" };
  }
  const merchant = item.merchant.name ?? "A payment";
  const foreign = item.merchant.amount !== null && item.merchant.currency && item.merchant.currency !== "USD" ? formatCurrency(item.merchant.amount, item.merchant.currency) : null;
  switch (item.kind) {
    case "authorisation":
      return { title: merchant, amount: `−${usd(item.amount)}`, note: ["Pending", foreign].filter(Boolean).join(" · "), tone: "plain" };
    case "settlement":
      return { title: merchant, amount: `−${usd(item.amount)}`, note: foreign, tone: "plain" };
    case "reversal":
      return { title: merchant, amount: `+${usd(item.amount)}`, note: "Payment released", tone: "good" };
    case "refund":
      return { title: merchant, amount: `+${usd(item.amount)}`, note: "Refund", tone: "good" };
    case "fee":
      return { title: "Card fee", amount: `−${usd(item.amount)}`, note: null, tone: "plain" };
    default:
      return { title: merchant, amount: usd(item.amount), note: `Declined: ${(item.decline_reason ?? "refused").replace(/\.+$/, "")}`, tone: "bad" };
  }
}
