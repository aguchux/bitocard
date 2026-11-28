import "server-only";
import { cookies } from "next/headers";
import { apiUrl, storeApi } from "./api";
import { shopperHeader } from "./customer";
import { type Promotions, referralCookie } from "./referral-links";
import { storeSubdomain } from "./store";

/** What BitoCard's promotions offer now (bitocard.com only; null on resellers' stores or when the API cannot say). Cached a minute. */
export async function currentPromotions(country?: string | null): Promise<Promotions | null> {
  if (await storeSubdomain()) return null;
  const result = await storeApi<Promotions>(`/v1/store/promotions${country ? `?country=${encodeURIComponent(country)}` : ""}`);
  return result.ok ? result.data : null;
}

/** Tells the API a referral link was opened on the web; never waits long and never fails the visit. */
export async function recordReferralVisit(code: string) {
  try {
    await fetch(apiUrl("/v1/store/promotions/referral-visits"), {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json", ...(await shopperHeader()) },
      body: JSON.stringify({ code }),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // Counting is best effort: the link still works.
  }
}

/** The referral code a link left on this browser, if any. */
export async function savedReferralCode() {
  return (await cookies()).get(referralCookie)?.value ?? null;
}

/** Forgets the code once it has been used to sign up. */
export async function forgetReferralCode() {
  (await cookies()).delete(referralCookie);
}
