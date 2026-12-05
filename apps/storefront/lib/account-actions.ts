"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseMoney, type StoreWalletOption } from "@bitocard/api-client/storefront";
import { type Customer, customerApi, dropSession, keepSession, keepTransactionPin, safeNext, siteOrigin } from "@/lib/customer";
import { forgetSignedIn, rememberSignedIn } from "@/lib/handoff";
import { giftTokenOf } from "@/lib/gifts";
import { cleanReferralCode } from "@/lib/referral-links";
import { forgetReferralCode } from "@/lib/referrals";

/** What a form shows after its action: an error (with the field it is about), or a note. */
export type FormState = {
  error?: string;
  field?: string | null;
  notice?: string;
  /** Paying from the wallet: the price quoted, for the customer to confirm before it is taken. */
  preview?: { quote_id: string; amount: number; currency: string; wallet_balance: number; expires_at: string; wallet_options: StoreWalletOption[] };
};

type SessionReply = { customer: Customer; session: { token: string } };

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const failed = (result: { message: string; param: string | null }): FormState => ({ error: result.message, field: result.param });

export async function signUp(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<SessionReply>("POST", "/v1/store/account/signup", {
    name: text(form, "name"),
    email: text(form, "email"),
    password: String(form.get("password") ?? ""),
    country: text(form, "country") || undefined,
    // Optional: the PhoneInput writes it in E.164 only once it is a valid number for the shown country.
    phone: text(form, "phone") || undefined,
    // bitocard.com: who invited them (a code that names nobody is ignored by the API, never refused).
    referral_code: cleanReferralCode(text(form, "referral_code")) ?? undefined,
    // Signing up through a gift's link (`next` is its page): its sender counts as who invited them.
    gift_token: giftTokenOf(text(form, "next")) ?? undefined,
    // From solving the human check, where it is asked.
    human_token: text(form, "human_token") || undefined,
  });
  if (!result.ok) return failed(result);
  await keepSession(result.data.session);
  await rememberSignedIn(result.data.customer);
  await forgetReferralCode();
  redirect(`/account/verify?next=${encodeURIComponent(safeNext(form.get("next")))}`);
}

export async function signIn(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<SessionReply>("POST", "/v1/store/account/signin", {
    email: text(form, "email"),
    password: String(form.get("password") ?? ""),
    human_token: text(form, "human_token") || undefined,
  });
  if (!result.ok) return failed(result);
  await keepSession(result.data.session);
  await rememberSignedIn(result.data.customer);
  const next = safeNext(form.get("next"));
  redirect(result.data.customer.email_verified ? next : `/account/verify?next=${encodeURIComponent(next)}`);
}

export async function signOut() {
  await customerApi("POST", "/v1/store/account/signout", {});
  await dropSession();
  await forgetSignedIn();
  revalidatePath("/", "layout");
  redirect("/");
}

export async function verifyEmail(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<Customer>("POST", "/v1/store/account/email/verify", { code: text(form, "code") });
  if (!result.ok) return failed(result);
  redirect(safeNext(form.get("next")));
}

/** Before the email is confirmed: move the account to the right address, and the new code goes there. */
export async function changeUnconfirmedEmail(_state: FormState, form: FormData): Promise<FormState> {
  const email = text(form, "email");
  const result = await customerApi<Customer>("POST", "/v1/store/account/email", { email });
  if (!result.ok) return failed(result);
  revalidatePath("/account", "layout");
  return { notice: `We sent a new code to ${result.data.email}.` };
}

export async function resendCode(): Promise<FormState> {
  const result = await customerApi<Customer>("POST", "/v1/store/account/email/resend", {});
  return result.ok ? { notice: "We have sent you a new code." } : failed(result);
}

export async function forgotPassword(_state: FormState, form: FormData): Promise<FormState> {
  const email = text(form, "email");
  const result = await customerApi("POST", "/v1/store/account/password/forgot", { email });
  if (!result.ok) return failed(result);
  redirect(`/reset-password?email=${encodeURIComponent(email)}`);
}

export async function resetPassword(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<SessionReply>("POST", "/v1/store/account/password/reset", {
    email: text(form, "email"),
    code: text(form, "code"),
    password: String(form.get("password") ?? ""),
  });
  if (!result.ok) return failed(result);
  await keepSession(result.data.session);
  await rememberSignedIn(result.data.customer);
  redirect("/account");
}

export async function updateName(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<Customer>("POST", "/v1/store/account/profile", { name: text(form, "name") });
  if (!result.ok) return failed(result);
  // Every account screen shows the name (the Account page, Profile, the header's menu).
  revalidatePath("/account", "layout");
  return { notice: "Saved." };
}

export async function addProfilePhone(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<{ object: 'notice'; phone: string }>('POST', '/v1/store/account/phone', { phone: text(form, 'phone') });
  return result.ok ? { notice: `We sent a code to ${result.data.phone}.` } : failed(result);
}

export async function verifyProfilePhone(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<Customer>('POST', '/v1/store/account/phone/verify', { code: text(form, 'code') });
  if (!result.ok) return failed(result);
  revalidatePath('/account/profile/details');
  return { notice: 'Your phone number is confirmed.' };
}

/** Another number: a code is texted to it (it joins the list once confirmed, never moving the default). */
export async function addAnotherPhone(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<{ object: "notice"; phone: string }>("POST", "/v1/store/account/phones", { phone: text(form, "phone") });
  return result.ok ? { notice: `We sent a code to ${result.data.phone}.` } : failed(result);
}

export async function verifyAnotherPhone(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<unknown>("POST", "/v1/store/account/phones/verify", { code: text(form, "code") });
  if (!result.ok) return failed(result);
  revalidatePath("/account", "layout");
  return { notice: "Your number is confirmed." };
}

export async function makeDefaultPhone(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<unknown>("POST", "/v1/store/account/phones/default", { phone: text(form, "phone") });
  if (!result.ok) return failed(result);
  revalidatePath("/account", "layout");
  return { notice: "That is now your default number." };
}

export async function removePhone(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<unknown>("DELETE", `/v1/store/account/phones/${encodeURIComponent(text(form, "phone"))}`);
  if (!result.ok) return failed(result);
  revalidatePath("/account", "layout");
  return { notice: "Number removed." };
}

/** Sets the country of an account from before it was asked (once: it never changes after). */
export async function setCountry(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<Customer>("POST", "/v1/store/account/profile", { country: text(form, "country") });
  if (!result.ok) return failed(result);
  revalidatePath("/", "layout");
  return { notice: "Saved. Your wallet and prices are now in your country's currency." };
}

export async function changePassword(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<Customer>("POST", "/v1/store/account/password/change", {
    current_password: String(form.get("current_password") ?? ""),
    password: String(form.get("password") ?? ""),
  });
  return result.ok ? { notice: "Your password has changed. Other devices have been signed out." } : failed(result);
}

/** Sets/replaces the transaction PIN and unlocks it for this encrypted web session. */
export async function setTransactionPin(_state: FormState, form: FormData): Promise<FormState> {
  const pin = text(form, "pin");
  if (pin !== text(form, "pin_confirmation")) return { error: "The two PINs are not the same.", field: "pin_confirmation" };
  const result = await customerApi<{ object: "transaction_pin" }>("POST", "/v1/store/account/transaction-pin", {
    pin,
  });
  if (!result.ok) return failed(result);
  if (!(await keepTransactionPin(pin))) return { error: "The secure PIN cookie is not configured. Ask support to configure it." };
  revalidatePath("/account", "layout");
  return { notice: "Transaction PIN saved and unlocked on this device." };
}

export async function verifyTransactionPinCode(_state: FormState, form: FormData): Promise<FormState> {
  const result = await customerApi<{ object: "transaction_pin_code_verified" }>("POST", "/v1/store/account/transaction-pin/code/verify", {
    code: text(form, "code"),
  });
  return result.ok ? { notice: "Email code verified." } : failed(result);
}

export async function sendTransactionPinCode(): Promise<FormState> {
  const result = await customerApi<{ sent_to: string }>("POST", "/v1/store/account/transaction-pin/code", {});
  return result.ok ? { notice: `We emailed a six-digit code to ${result.data.sent_to}. It expires in 30 minutes.` } : failed(result);
}

/** Unlocks an existing transaction PIN without changing it or signing out other devices. */
export async function unlockTransactionPin(_state: FormState, form: FormData): Promise<FormState> {
  const pin = text(form, "pin");
  const result = await customerApi<{ object: "transaction_pin_verified" }>("POST", "/v1/store/account/transaction-pin/verify", {}, { headers: { "bitocard-transaction-pin": pin } });
  // Here the PIN was just typed, so a refusal is about that PIN, not one saved on this browser.
  if (!result.ok && result.code === "transaction_pin_incorrect") return { error: "That transaction PIN is incorrect.", field: "pin" };
  if (!result.ok) return failed(result);
  return (await keepTransactionPin(pin)) ? { notice: "Transactions are unlocked on this device." } : { error: "The secure PIN cookie is not configured. Ask support to configure it." };
}

type Checkout = { object: "checkout"; id: string; mode: "test" | "live"; checkout_url: string | null };
type Preview = { object: "checkout_preview"; quote_id: string; amount: number; currency: string; wallet_balance: number; expires_at: string; wallet_options?: StoreWalletOption[] };

/**
 * Opens the payment page for the product chosen; the payment page returns to the order. Paying from the wallet takes two
 * steps: the price is quoted for the customer to see (`preview`), then that quote is paid (`quote_id`).
 */
export async function startCheckout(_state: FormState, form: FormData): Promise<FormState> {
  const recipient: Record<string, string> = {};
  for (const name of ["phone", "account_number", "email"] as const) {
    const value = text(form, `recipient_${name}`);
    if (value) recipient[name] = value;
  }
  // A listed value comes in minor units; an amount the customer typed ("1,500.50"), in the face currency's main unit.
  const amount = text(form, "face_value_minor")
    ? Number(text(form, "face_value_minor"))
    : (parseMoney(text(form, "face_value"), text(form, "amount_currency") || "USD") ?? Number.NaN);
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Choose a value.", field: "face_value" };
  const method = text(form, "method") || undefined;
  const fromWallet = form.get("wallet_required") === "1" || method === "wallet";
  const quoteId = text(form, "quote_id") || undefined;
  // Which wallet pays the quote: the country's (default) or US dollars.
  const walletCurrency = text(form, "wallet_currency") || undefined;
  const result = await customerApi<Checkout | Preview>("POST", "/v1/store/checkouts", {
    product_id: text(form, "product_id"),
    face_value: amount,
    quantity: Number(text(form, "quantity") || 1),
    country: text(form, "country"),
    method,
    recipient: Object.keys(recipient).length ? recipient : undefined,
    return_url: `${await siteOrigin()}/checkout/return`,
    ...(fromWallet ? (quoteId ? { quote_id: quoteId, wallet_currency: walletCurrency } : { preview: true }) : {}),
  });
  if (!result.ok) {
    if (result.status === 401) redirect(`/signin?next=${encodeURIComponent(safeNext(form.get("back"), "/"))}`);
    if (result.code === "email_not_verified") redirect(`/account/verify?next=${encodeURIComponent(safeNext(form.get("back"), "/"))}`);
    if (result.code === "customer_verification_required") redirect(`/account/verification?country=${encodeURIComponent(text(form, "country"))}`);
    // The wallet is too low: the form offers a top-up.
    if (result.code === "wallet_balance_low") return { error: result.message, field: "wallet" };
    return failed({ ...result, param: result.param?.replace(/^recipient\./, "recipient_") ?? null });
  }
  if (result.data.object === "checkout_preview") {
    const { quote_id, amount, currency, wallet_balance, expires_at } = result.data;
    const wallet_options = result.data.wallet_options ?? [{ currency, amount, balance: wallet_balance, enough: wallet_balance >= amount }];
    return { preview: { quote_id, amount, currency, wallet_balance, expires_at, wallet_options } };
  }
  // Live: to the payment page. Paid from the wallet, or in the sandbox: straight to the order.
  redirect(result.data.mode === "live" && result.data.checkout_url ? result.data.checkout_url : `/account/orders/${result.data.id}`);
}

/** Sandbox orders only: pay (or fail) without a payment page. */
/** The customer gave up on an order's payment page: the order is closed (placed instead if it was paid after all). */
export async function cancelCheckout(form: FormData) {
  const id = text(form, "id");
  const result = await customerApi("POST", `/v1/store/checkouts/${encodeURIComponent(id)}/cancel`, {});
  revalidatePath(`/account/orders/${id}`);
  if (!result.ok) redirect(`/account/orders/${encodeURIComponent(id)}?cancel_error=${encodeURIComponent(result.code ?? "unavailable")}`);
}

export async function simulateCheckout(form: FormData) {
  const id = text(form, "id");
  await customerApi("POST", `/v1/store/checkouts/${encodeURIComponent(id)}/simulate`, { outcome: text(form, "outcome"), order: text(form, "order") || undefined });
  revalidatePath(`/account/orders/${id}`);
}

export async function rateGiftCard(form: FormData) {
  const id = text(form, "id");
  const result = await customerApi("POST", `/v1/store/checkouts/${encodeURIComponent(id)}/gift-card-review`, {
    rating: Number(text(form, "rating")),
    review: text(form, "review") || undefined,
  });
  revalidatePath(`/account/orders/${id}`);
  if (!result.ok) redirect(`/account/orders/${encodeURIComponent(id)}?rating_error=${encodeURIComponent(result.code ?? "unavailable")}`);
}

type Verification = { url?: string | null; status: string };

/**
 * Starts the identity check and sends the customer to it: BitoCard Verify (verify.bitocard.com) in its countries, no
 * BVN asked; else the BVN check in Nigeria and the identity partner elsewhere. It returns to this store's own page.
 */
export async function startVerification(_state: FormState, form: FormData): Promise<FormState> {
  const country = text(form, "country");
  const ours = text(form, "provider") === "bitocard";
  const result = await customerApi<Verification>("POST", "/v1/store/account/verification", {
    country,
    first_name: text(form, "first_name"),
    last_name: text(form, "last_name"),
    bvn: ours ? undefined : text(form, "bvn") || undefined,
    consent: form.get("consent") === "on",
    // Start again: the unfinished check is closed and a new one opened from scratch.
    ...(form.get("restart") === "1" ? { restart: true } : {}),
    redirect_url: `${await siteOrigin()}/account/verification?country=${encodeURIComponent(country)}`,
  });
  if (!result.ok) return failed(result);
  if (result.data.url) redirect(result.data.url);
  revalidatePath("/account/verification");
  return { notice: result.data.status === "approved" ? "You are verified." : "Your check has started." };
}
