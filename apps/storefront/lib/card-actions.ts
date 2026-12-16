"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseMoney } from "@bitocard/api-client/storefront";
import type { CardDetails, CardPrice, StoreCard, StoreCardActivity, StoreCardholder, StoreCardSummary } from "@/lib/cards";
import { customerApi } from "@/lib/customer";

const list = "/account/cards";
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const cardPage = (id: string) => `${list}/${encodeURIComponent(id)}`;
const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

/** A card form's state: an error or notice, the price to confirm, or where to go once it is done. */
export type CardFormState = { error?: string; field?: string | null; notice?: string; price?: CardPrice; key?: string };

function signedOut(status: number, next: string) {
  if (status === 401) redirect(`/signin?next=${encodeURIComponent(next)}`);
}

export async function cardSummary(archived = false): Promise<StoreCardSummary | null> {
  const result = await customerApi<StoreCardSummary>("GET", archived ? "/v1/store/cards?archived=true" : "/v1/store/cards");
  return result.ok ? result.data : null;
}

export async function card(id: string): Promise<StoreCard | null> {
  if (!isId(id)) return null;
  const result = await customerApi<StoreCard>("GET", `/v1/store/cards/${id}`);
  return result.ok ? result.data : null;
}

export async function cardActivity(id: string): Promise<StoreCardActivity[]> {
  if (!isId(id)) return [];
  const result = await customerApi<{ data: StoreCardActivity[] }>("GET", `/v1/store/cards/${id}/activity`);
  return result.ok ? result.data.data : [];
}

/** The holder's details, passed to the card partner and never kept by BitoCard. */
export async function enrolCardholder(_state: CardFormState, form: FormData): Promise<CardFormState> {
  if (form.get("consent") !== "on") return { error: "Agree to your details being shared with our card partner to continue.", field: "consent" };
  const result = await customerApi<StoreCardholder>("POST", "/v1/store/cards/cardholder", {
    consent: true,
    id_type: text(form, "id_type"),
    id_number: text(form, "id_number"),
    date_of_birth: text(form, "date_of_birth") || undefined,
    address_line1: text(form, "address_line1"),
    city: text(form, "city"),
    state: text(form, "state") || undefined,
    occupation: text(form, "occupation") || undefined,
    employment_status: text(form, "employment_status") || undefined,
    account_purpose: text(form, "account_purpose") || undefined,
    annual_income: text(form, "annual_income") || undefined,
    expected_monthly_volume: text(form, "expected_monthly_volume") || undefined,
  });
  if (!result.ok) {
    signedOut(result.status, `${list}/new`);
    return { error: result.message, field: result.param };
  }
  revalidatePath(list, "layout");
  if (result.data.status === "approved") return { notice: "You are approved. Choose how to pay for your card." };
  if (result.data.status === "pending") return { notice: "Our card partner is checking your details. This usually takes a minute or two." };
  return { error: result.data.status_reason ?? "Your details could not be checked. Check them and try again." };
}

/**
 * Gets a card: the first press quotes the fee from the chosen wallet (`intent=price`), the second takes it at that
 * price (`expected_amount`) with the transaction PIN, and opens the card.
 */
export async function createCard(_state: CardFormState, form: FormData): Promise<CardFormState> {
  const currency = text(form, "currency") || "USD";
  const label = text(form, "label") || undefined;
  if (text(form, "intent") === "price") {
    const result = await customerApi<CardPrice>("POST", "/v1/store/cards", { currency, label, preview: true });
    if (!result.ok) return { error: result.message, field: result.param };
    return { price: result.data };
  }
  const expected = Number(text(form, "expected_amount"));
  const result = await customerApi<StoreCard>("POST", "/v1/store/cards", { currency, label, expected_amount: Number.isFinite(expected) ? expected : undefined }, { idempotencyKey: text(form, "key") });
  if (!result.ok) {
    signedOut(result.status, `${list}/new`);
    return { error: result.message, field: result.param };
  }
  revalidatePath("/account", "layout");
  redirect(cardPage(result.data.id));
}

/**
 * Adds money to a card (`direction=fund`, withdrawable money only) or moves it to a wallet (`unload`): the price
 * first, then sent at it with the transaction PIN.
 */
export async function moveCardMoney(_state: CardFormState, form: FormData): Promise<CardFormState> {
  const id = text(form, "id");
  const direction = text(form, "direction") === "unload" ? "unload" : "fund";
  const currency = text(form, "currency") || "USD";
  const amount = parseMoney(text(form, "amount"), "USD");
  if (!isId(id)) return { error: "No such card." };
  if (amount === null || amount < 1) return { error: "Enter an amount.", field: "amount" };
  const path = `/v1/store/cards/${id}/${direction}`;
  if (text(form, "intent") === "price") {
    const result = await customerApi<CardPrice>("POST", path, { amount, currency, preview: true });
    if (!result.ok) return { error: result.message, field: result.param === "amount" ? "amount" : result.param };
    return { price: result.data };
  }
  const expected = Number(text(form, "expected_amount"));
  const result = await customerApi<{ card: StoreCard }>("POST", path, { amount, currency, expected_amount: Number.isFinite(expected) ? expected : undefined }, { idempotencyKey: text(form, "key") });
  if (!result.ok) {
    signedOut(result.status, cardPage(id));
    return { error: result.message, field: result.param === "amount" ? "amount" : result.param };
  }
  revalidatePath("/account", "layout");
  return { notice: direction === "fund" ? "Money is on its way to your card." : "Money is on its way to your wallet." };
}

/**
 * The holder disputes a payment on the card: a dispute opens and is filed with the card partner. "I don't recognise
 * this payment" also freezes the card.
 */
export async function disputeCardPayment(_state: CardFormState, form: FormData): Promise<CardFormState> {
  const id = text(form, "id");
  const transaction = text(form, "transaction");
  const reason = text(form, "reason");
  const message = text(form, "message");
  if (!isId(id) || !isId(transaction)) return { error: "That payment cannot be disputed." };
  if (!["unrecognised", "not_received", "duplicate", "wrong_amount"].includes(reason)) return { error: "Choose what went wrong.", field: "reason" };
  if (message.length < 10) return { error: "Tell us what happened, in at least 10 characters.", field: "message" };
  const result = await customerApi<{ dispute_id: string; card_frozen: boolean }>("POST", `/v1/store/cards/${id}/transactions/${transaction}/dispute`, { reason, message });
  if (!result.ok) {
    signedOut(result.status, cardPage(id));
    return { error: result.message, field: result.param };
  }
  revalidatePath("/account", "layout");
  return { notice: result.data.card_frozen ? "Dispute opened, and your card is frozen to keep it safe. We have filed it with our card partner." : "Dispute opened. We have filed it with our card partner and will tell you the outcome." };
}

/** Freezing, unfreezing, closing (with the PIN) and removing a closed card from the list. */
export async function cardAction(_state: CardFormState, form: FormData): Promise<CardFormState> {
  const id = text(form, "id");
  const action = text(form, "action");
  if (!isId(id) || !["freeze", "unfreeze", "terminate", "archive"].includes(action)) return { error: "That cannot be done." };
  const result = await customerApi<StoreCard>("POST", `/v1/store/cards/${id}/${action}`, action === "archive" ? { archived: true } : {});
  if (!result.ok) {
    signedOut(result.status, cardPage(id));
    return { error: result.message };
  }
  revalidatePath("/account", "layout");
  if (action === "archive") redirect(list);
  return { notice: action === "freeze" ? "Card frozen." : action === "unfreeze" ? "Card unfrozen." : "Your card is closing. What is left on it goes back to your US dollar wallet." };
}

/**
 * The card's details from the partner's short-lived token, after the transaction PIN. They pass through this server
 * only in memory, straight to the page, and are never logged or kept.
 */
export async function revealCard(_state: { error?: string; details?: CardDetails }, form: FormData): Promise<{ error?: string; details?: CardDetails }> {
  const id = text(form, "id");
  if (!isId(id)) return { error: "No such card." };
  const result = await customerApi<CardDetails>("POST", `/v1/store/cards/${id}/reveal`, {});
  if (!result.ok) {
    signedOut(result.status, cardPage(id));
    return { error: result.message };
  }
  const shown = result.data;
  return { details: shown.kind === "secure_view_url" ? { kind: shown.kind, url: shown.url } : { kind: "details", number: shown.number, cvv: shown.cvv, exp_month: shown.exp_month, exp_year: shown.exp_year } };
}

/** Sandbox stores only: spending on the card as the card partner would report it. */
export async function simulateCard(form: FormData) {
  const id = text(form, "id");
  if (!isId(id)) return;
  const kind = text(form, "kind");
  const amounts: Record<string, number> = { purchase: 500, authorisation: 300, refund: 200, decline: 100_000 };
  await customerApi("POST", `/v1/store/cards/${id}/simulate`, { kind, amount: amounts[kind] ?? 500, merchant: kind === "authorisation" ? "Sandbox Hotel" : "Sandbox Shop" });
  revalidatePath(cardPage(id));
}
