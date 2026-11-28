import { NextResponse, type NextRequest } from "next/server";
import { cleanReferralCode, referralCookie, referralCookieMaxAge } from "@/lib/referral-links";
import { recordReferralVisit } from "@/lib/referrals";
import { storeSubdomain } from "@/lib/store";

/**
 * A customer's referral link (bitocard.com only): counts the visit, keeps the code in this site's own `bc_ref` cookie
 * (so sign-up fills it in, even if they sign up later) and opens sign-up with it. On a reseller's store, or with a code
 * that cannot be one, it simply opens the home page.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const code = cleanReferralCode((await params).code);
  if (!code || (await storeSubdomain())) return NextResponse.redirect(new URL("/", request.url), 307);
  await recordReferralVisit(code);
  const response = NextResponse.redirect(new URL(`/signup?ref=${encodeURIComponent(code)}`, request.url), 307);
  response.cookies.set(referralCookie, code, { maxAge: referralCookieMaxAge, path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production" });
  response.headers.set("cache-control", "no-store");
  return response;
}
