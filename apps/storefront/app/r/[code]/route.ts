import { NextResponse, type NextRequest } from "next/server";
import { siteOrigin } from "@/lib/customer";
import { androidPackage, cleanReferralCode, isAndroidPhone, referralCookie, referralCookieMaxAge } from "@/lib/referral-links";
import { recordReferralVisit } from "@/lib/referrals";
import { storeSubdomain } from "@/lib/store";

/**
 * A customer's referral link (bitocard.com only): counts the visit, keeps the code in this site's own `bc_ref` cookie
 * (so sign-up fills it in, even if they sign up later) and opens sign-up with it, or, on an Android phone (where the app
 * is on Play), the Get the app page, which offers the app (the code passed through Play) or the web. On a reseller's
 * store, or with a code that cannot be one, it simply opens the home page. Redirects use the site's own address, never
 * `request.url`, which behind the cluster's proxy is the container's (0.0.0.0:3000).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const code = cleanReferralCode((await params).code);
  if (!code || (await storeSubdomain())) return NextResponse.redirect(new URL("/", await siteOrigin()), 307);
  await recordReferralVisit(code);
  const page = androidPackage() && isAndroidPhone(request.headers.get("user-agent")) ? "/get-app" : "/signup";
  const response = NextResponse.redirect(new URL(`${page}?ref=${encodeURIComponent(code)}`, await siteOrigin()), 307);
  response.cookies.set(referralCookie, code, { maxAge: referralCookieMaxAge, path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production" });
  response.headers.set("cache-control", "no-store");
  response.headers.set("vary", "user-agent");
  return response;
}
