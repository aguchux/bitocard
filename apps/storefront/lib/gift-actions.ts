"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { nairaToMinor } from "./airtime-rules";
import { customerApi } from "./customer";
import { type GiftClaimView, type GiftKind, type GiftPreview, type StoreGift, giftTokenPattern } from "./gifts";

const uuid = /^[0-9a-f-]{36}$/i;
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export type GiftSendState = { error?: string; field?: string | null; estimate?: GiftPreview };
export type GiftFundsState = { error?: string; needed?: { amount: number; currency: string } };

const kinds: GiftKind[] = ["airtime", "data", "gift_card"];
/** "25" or "25.50" in minor units (gift cards may have cents); null for anything else. */
function centsOf(text: string) {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.replace(/[,\s]/g, ""));
  if (!match) return null;
  const value = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return value > 0 ? value : null;
}
export type GiftClaimState = { error?: string; field?: string | null; claimed?: GiftClaimView };

export type GiftClaimCodeResult = { sent?: boolean; error?: string; field?: string | null };

/** A gift card giveaway: texts a code to the claimer's number, which their claim then carries. */
export async function sendGiftClaimCode(token: string, phone: string): Promise<GiftClaimCodeResult> {
  if (!giftTokenPattern.test(token)) return { error: "This link is not valid." };
  if (phone.length < 7) return { error: "Enter your mobile number.", field: "phone" };
  const result = await customerApi<{ object: "gift_claim_code"; phone: string; expires_at: string }>("POST", `/v1/store/gifts/claim/${token}/code`, { phone });
  return result.ok ? { sent: true } : { error: result.message, field: result.param ?? null };
}

/**
 * Sending a gift: first what it locks (nothing paid), then, with the terms ticked, locking exactly that from the wallet.
 * Opens the gift's page, with its link to share.
 */
export async function sendGift(_state: GiftSendState, form: FormData): Promise<GiftSendState> {
  const visibility = text(form, "visibility") === "public" ? "public" : "private";
  const kind = (kinds as string[]).includes(text(form, "kind")) ? (text(form, "kind") as GiftKind) : "airtime";
  const network = text(form, "product_id");
  const country = text(form, "country").toUpperCase();
  // A data plan is one value (the API knows it); a gift card's may have cents; airtime is whole.
  const amount = kind === "data" ? null : kind === "gift_card" ? centsOf(text(form, "amount")) : nairaToMinor(text(form, "amount"));
  if (kind !== "data" && !amount) return { error: kind === "gift_card" ? "Choose the value." : "Enter a whole amount.", field: "amount" };
  if (network && !uuid.test(network)) return { error: "Choose the network.", field: "product_id" };
  if (kind !== "airtime" && !network) return { error: kind === "data" ? "Choose the data plan." : "Choose the gift card.", field: "product_id" };
  if (!network && !/^[A-Z]{2}$/.test(country)) return { error: "Choose the network.", field: "product_id" };
  const message = text(form, "message");
  // Who it is from, in the sender's own words (a name or a brand): the API checks it.
  const from = text(form, "from_name").replace(/\s+/g, " ").trim();
  const email = text(form, "recipient_email");
  const days = Number(text(form, "expires_in_days")) || undefined;
  // A giveaway: how many people may claim it (each number and account once).
  const claims = text(form, "claims") ? Number(text(form, "claims")) : 1;
  if (!Number.isInteger(claims) || claims < 1 || claims > 10_000) return { error: "Choose how many people can claim it.", field: "claims" };
  if (claims > 1 && visibility === "private" && email) return { error: "A giveaway is for many people: leave the email empty.", field: "recipient_email" };
  const body = {
    kind,
    visibility,
    ...(network ? { product_id: network } : { country }),
    ...(amount ? { amount } : {}),
    ...(message ? { message } : {}),
    ...(from ? { from_name: from } : {}),
    ...(visibility === "private" && email ? { recipient_email: email } : {}),
    ...(days ? { expires_in_days: days } : {}),
    ...(claims > 1 ? { claims } : {}),
    ...(/^[0-9a-f-]{36}$/.test(text(form, "background_id")) ? { background_id: text(form, "background_id") } : {}),
  };
  const expected = Number(text(form, "expected"));
  if (!expected) {
    const preview = await customerApi<GiftPreview>("POST", "/v1/store/gifts", { ...body, preview: true });
    return preview.ok ? { estimate: preview.data } : { error: preview.message, field: preview.param ?? null };
  }
  if (form.get("terms") !== "on") return { error: "Tick that you accept the gift terms.", field: "terms" };
  const result = await customerApi<StoreGift>("POST", "/v1/store/gifts", { ...body, expected_amount: expected, terms_version: text(form, "terms_version") });
  if (!result.ok) return { error: result.message, field: result.code === "price_changed" ? null : (result.param ?? null) };
  revalidatePath("/account", "layout");
  redirect(`/account/gifts/${result.data.id}?sent=1`);
}

export async function cancelGift(id: string) {
  if (!uuid.test(id)) return;
  await customerApi<StoreGift>("POST", `/v1/store/gifts/${id}/cancel`, {});
  revalidatePath("/account", "layout");
}

/** Claiming a gift to a number: the page then follows it until it is delivered. */
export async function claimGift(_state: GiftClaimState, form: FormData): Promise<GiftClaimState> {
  const token = text(form, "token");
  if (!giftTokenPattern.test(token)) return { error: "This link is not valid." };
  let body: Record<string, string>;
  if (form.has("email")) {
    // Gift cards: an email address (a private gift's claimer may leave it for their account's).
    const email = text(form, "email");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address.", field: "email" };
    if (!email && form.get("signed_in") !== "1") return { error: "Enter the email address to send the gift card to.", field: "email" };
    body = email ? { email } : {};
    // A gift card giveaway: the claimer's number and the code texted to it (each number claims once).
    if (form.get("confirm_number") === "1") {
      const phone = text(form, "phone");
      const code = text(form, "code").replace(/\s/g, "");
      if (phone.length < 7) return { error: "Enter your mobile number.", field: "phone" };
      if (!/^\d{6}$/.test(code)) return { error: "Enter the 6-digit code we texted to your number.", field: "code" };
      body = { ...body, phone, code };
    }
  } else {
    const phone = text(form, "phone");
    if (phone.length < 7) return { error: "Enter the mobile number to send it to.", field: "phone" };
    const network = text(form, "network");
    body = { phone, ...(network ? { network } : {}) };
  }
  const result = await customerApi<GiftClaimView>("POST", `/v1/store/gifts/claim/${token}`, body);
  if (!result.ok) return { error: result.message, field: result.param ?? null };
  revalidatePath(`/g/${token}`);
  return { claimed: result.data };
}

/**
 * A gift whose price went past what it locked: first how much more (nothing taken), then adding exactly that, which
 * lets it be claimed again.
 */
export async function addGiftFunds(_state: GiftFundsState, form: FormData): Promise<GiftFundsState> {
  const id = text(form, "id");
  if (!uuid.test(id)) return { error: "No such gift." };
  const expected = Number(text(form, "expected"));
  if (!expected) {
    const preview = await customerApi<{ amount: number; currency: string }>("POST", `/v1/store/gifts/${id}/add-funds`, { preview: true });
    if (!preview.ok) return { error: preview.message };
    if (!("amount" in preview.data)) {
      revalidatePath(`/account/gifts/${id}`);
      return {};
    }
    return { needed: { amount: preview.data.amount, currency: preview.data.currency } };
  }
  const result = await customerApi<StoreGift>("POST", `/v1/store/gifts/${id}/add-funds`, { expected_amount: expected });
  if (!result.ok) return { error: result.message };
  revalidatePath(`/account/gifts/${id}`);
  return {};
}
