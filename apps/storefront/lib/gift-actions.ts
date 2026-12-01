"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { nairaToMinor } from "./airtime-rules";
import { customerApi } from "./customer";
import { type GiftClaimView, type GiftPreview, type StoreGift, giftTokenPattern } from "./gifts";

const uuid = /^[0-9a-f-]{36}$/i;
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export type GiftSendState = { error?: string; field?: string | null; estimate?: GiftPreview };
export type GiftClaimState = { error?: string; field?: string | null; claimed?: GiftClaimView };

/**
 * Sending a gift: first what it locks (nothing paid), then, with the terms ticked, locking exactly that from the wallet.
 * Opens the gift's page, with its link to share.
 */
export async function sendGift(_state: GiftSendState, form: FormData): Promise<GiftSendState> {
  const visibility = text(form, "visibility") === "public" ? "public" : "private";
  const network = text(form, "product_id");
  const country = text(form, "country").toUpperCase();
  const amount = nairaToMinor(text(form, "amount"));
  if (!amount) return { error: "Enter a whole amount.", field: "amount" };
  if (network && !uuid.test(network)) return { error: "Choose the network.", field: "product_id" };
  if (!network && !/^[A-Z]{2}$/.test(country)) return { error: "Choose the network.", field: "product_id" };
  const message = text(form, "message");
  const email = text(form, "recipient_email");
  const days = Number(text(form, "expires_in_days")) || undefined;
  const body = {
    kind: "airtime",
    visibility,
    ...(network ? { product_id: network } : { country }),
    amount,
    ...(message ? { message } : {}),
    ...(visibility === "private" && email ? { recipient_email: email } : {}),
    ...(days ? { expires_in_days: days } : {}),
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
  const phone = text(form, "phone");
  if (!giftTokenPattern.test(token)) return { error: "This link is not valid." };
  if (phone.length < 7) return { error: "Enter the mobile number to send it to.", field: "phone" };
  const network = text(form, "network");
  const result = await customerApi<GiftClaimView>("POST", `/v1/store/gifts/claim/${token}`, { phone, ...(network ? { network } : {}) });
  if (!result.ok) return { error: result.message, field: result.param ?? null };
  revalidatePath(`/g/${token}`);
  return { claimed: result.data };
}
