import type { MetadataRoute } from "next";
import { siteUrl } from "@bitocard/ui/site";

export default function robots(): MetadataRoute.Robots {
  const origin = siteUrl(3000);
  // Order pages (`/a/<token>`) and gifts (`/g/<token>`) are private links, and referral links (`/r/<code>`) only
  // redirect: never crawled.
  return { rules: { userAgent: "*", allow: "/", disallow: ["/a/", "/g/", "/r/"] }, sitemap: new URL("/sitemap.xml", origin).href };
}
