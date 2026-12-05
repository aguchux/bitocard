import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { appUrl } from "@bitocard/ui/site";
import { apiUrl } from "./api";
import { customDomain, storeSubdomain } from "./store";
import { pinMessageFor } from "./transaction-pin";

/**
 * Store customers. The API gives a session token at sign-in; this server keeps it in its own first-party cookie and
 * sends it to the API in a header. Browsers never see the API or the token (the cookie is httpOnly).
 */
export const customerCookie = "bc_customer";
const transactionPinCookie = "bc_transaction_pin";
const sessionHeader = "bitocard-customer-session";
const transactionPinHeader = "bitocard-transaction-pin";
/** Names a reseller's store to the API (accounts belong to one store); none is bitocard.com. */
const storeHeader = "bitocard-store";
/** The shopper's address, signed (the API's `client-ip.ts`). */
const clientHeader = "bitocard-client";
const thirtyDays = 60 * 60 * 24 * 30;

/** `country` is chosen at sign-up and fixed (null for older accounts until they choose); prices and the wallet are in its `currency`. */
export type Customer = { object: "customer"; id: string; email: string; name: string; email_verified: boolean; phone: string | null; phone_verified: boolean; phone_verification_available: boolean; phone_verification_required?: boolean; transaction_pin_set: boolean; country: string | null; currency: string | null; created_at: string };

export type CustomerResult<T> = { ok: true; data: T } | { ok: false; status: number; code: string | null; message: string; param: string | null };

/**
 * The shopper's address, signed with the secret this server shares with the API (`STORE_SERVER_SECRET`), so the API
 * rate limits signed-out shoppers one by one instead of all of them together under this server's address. The address
 * comes from the platform (`x-real-ip`, else the first `x-forwarded-for`, which Vercel sets and callers cannot).
 */
export async function shopperHeader(now = Date.now()): Promise<Record<string, string>> {
  const secret = process.env.STORE_SERVER_SECRET;
  if (!secret) return {};
  const list = await headers();
  const ip = (list.get("x-real-ip") ?? list.get("x-forwarded-for")?.split(",")[0] ?? "").trim();
  if (!/^[0-9a-fA-F:.]{2,45}$/.test(ip)) return {};
  const t = Math.floor(now / 1000);
  return { [clientHeader]: `t=${t},ip=${ip},v1=${createHmac("sha256", secret).update(`${t}.${ip}`).digest("hex")}` };
}

/** An Idempotency-Key a form may name (its nonce): letters, digits, hyphens and underscores, 8 to 128 characters. */
const idempotencyKeyPattern = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * A request to a customer endpoint with the signed-in customer's session, the store and the shopper's signed address,
 * as it came back (for files, which are not JSON). Never cached; null when the API cannot be reached. Every POST
 * carries a fresh Idempotency-Key unless `idempotencyKey` names one (a form's nonce, so a double submit acts once). A
 * `FormData` body is sent as multipart, anything else as JSON.
 */
export async function customerFetch(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  options: { idempotencyKey?: string; headers?: Record<string, string> } = {},
): Promise<Response | null> {
  const jar = await cookies();
  const token = jar.get(customerCookie)?.value;
  const transactionPin = token ? openTransactionPin(jar.get(transactionPinCookie)?.value, token) : null;
  const store = await storeSubdomain();
  const form = body instanceof FormData;
  try {
    return await fetch(apiUrl(path), {
      method,
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(body !== undefined && !form ? { "content-type": "application/json" } : {}),
        ...(token ? { [sessionHeader]: token } : {}),
        ...(transactionPin ? { [transactionPinHeader]: transactionPin } : {}),
        ...(store ? { [storeHeader]: store } : {}),
        ...(await shopperHeader()),
        ...(method === "POST" ? { "idempotency-key": options.idempotencyKey && idempotencyKeyPattern.test(options.idempotencyKey) ? options.idempotencyKey : randomUUID() } : {}),
        ...options.headers,
      },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
  } catch {
    return null;
  }
}

/** Calls a customer endpoint (see `customerFetch`) and reads its JSON. Never throws. */
export async function customerApi<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  options: { idempotencyKey?: string; headers?: Record<string, string> } = {},
): Promise<CustomerResult<T>> {
  const res = await customerFetch(method, path, body, options);
  if (!res) return { ok: false, status: 0, code: null, message: "We could not reach the store. Try again shortly.", param: null };
  const json = (await res.json().catch(() => null)) as (T & { error?: { code?: string; message?: string; param?: string } }) | null;
  if (res.ok) return { ok: true, data: json as T };
  const code = json?.error?.code ?? null;
  // PIN refusals in the words the page's PIN prompt recognises, so it can offer the PIN wherever the form shows them.
  return { ok: false, status: res.status, code, message: pinMessageFor(code) ?? json?.error?.message ?? "Something went wrong. Try again.", param: json?.error?.param ?? null };
}

/** The signed-in customer, or null. Asked once per request. */
export const currentCustomer = cache(async (): Promise<Customer | null> => {
  if (!(await cookies()).get(customerCookie)?.value) return null;
  const result = await customerApi<Customer>("GET", "/v1/store/account");
  return result.ok ? result.data : null;
});

/** Keeps the session the API gave (Server Actions only). */
export async function keepSession(session: { token: string }) {
  (await cookies()).set(customerCookie, session.token, { maxAge: thirtyDays, path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production" });
}

export async function dropSession() {
  const jar = await cookies();
  jar.delete(customerCookie);
  jar.delete(transactionPinCookie);
}

function pinCookieKey() {
  const secret = process.env.CUSTOMER_PIN_COOKIE_SECRET ?? process.env.STORE_SERVER_SECRET;
  return secret ? createHash("sha256").update(secret).digest() : null;
}

/** Encrypts a web PIN for this one customer session. The browser only receives an HttpOnly ciphertext. */
export async function keepTransactionPin(pin: string) {
  const jar = await cookies();
  const session = jar.get(customerCookie)?.value;
  const key = pinCookieKey();
  if (!session || !key) return false;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(session));
  const ciphertext = Buffer.concat([cipher.update(pin, "utf8"), cipher.final()]);
  const sealed = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
  jar.set(transactionPinCookie, sealed, { maxAge: 60 * 60 * 12, path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production" });
  return true;
}

function openTransactionPin(value: string | undefined, session: string) {
  const key = pinCookieKey();
  if (!value || !key) return null;
  try {
    const sealed = Buffer.from(value, "base64url");
    if (sealed.length < 29) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12));
    decipher.setAAD(Buffer.from(session));
    decipher.setAuthTag(sealed.subarray(12, 28));
    const pin = Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString("utf8");
    return /^\d{6}$/.test(pin) ? pin : null;
  } catch {
    return null;
  }
}

/**
 * This site's own address, for payment pages to return to: built from the store's configured address
 * (`STOREFRONT_URL`, else bitocard.com on Vercel, else localhost) and the store's subdomain, never from forwarded
 * headers a proxy might let callers set.
 */
export async function siteOrigin() {
  const base = new URL(appUrl("storefront"));
  // On a reseller's own domain (confirmed by the API, never taken from the header alone) the shopper stays on it.
  const domain = await customDomain();
  if (domain) return `https://${domain}`;
  const store = await storeSubdomain();
  return store ? `${base.protocol}//${store}.${base.host}` : base.origin;
}

/** Only paths on this site are followed after signing in, never another site. */
export function safeNext(value: FormDataEntryValue | string | null | undefined, fallback = "/account") {
  const next = typeof value === "string" ? value : "";
  // Browsers drop tabs and newlines and read "\" as "/", so "/\t/evil.com" would become "//evil.com": refuse them anywhere.
  return next.startsWith("/") && !next.startsWith("//") && !/[\\\u0000-\u001f\u007f]/.test(next) ? next : fallback;
}
