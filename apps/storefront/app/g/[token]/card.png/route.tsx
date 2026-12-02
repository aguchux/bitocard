import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { loadFonts, ogImageSize } from "@bitocard/ui/og-image";
import { networkIcon } from "@/lib/airtime-rules";
import { bannerPlacement, giftCardBackground, giftCardColor, giftCardLines, giftCardLogo, giftCardTag, isBitoGift } from "@/lib/gift-card";
import { giftView } from "@/lib/gifts";

/** A bundled SVG as a data address, or null. */
async function svg(path: string | null) {
  if (!path) return null;
  try {
    return `data:image/svg+xml;base64,${(await readFile(join(process.cwd(), "public", path))).toString("base64")}`;
  } catch {
    return null;
  }
}

/** A bundled PNG as a data address, or null. */
async function png(path: string) {
  try {
    return `data:image/png;base64,${(await readFile(join(process.cwd(), "public", path))).toString("base64")}`;
  } catch {
    return null;
  }
}

/** The network's icon, or a gift card's brand icon (its slug, else the slug's first word: `amazon-us` is Amazon's). */
async function icon(gift: { kind: string; network: string | null; product: { brand: string } | null }) {
  if (gift.kind !== "gift_card") return svg(gift.network ? networkIcon(gift.network) : null);
  const brand = gift.product?.brand ?? "";
  if (!/^[a-z0-9-]{1,60}$/.test(brand)) return null;
  return (await svg(`brand-icons/${brand}.svg`)) ?? svg(`brand-icons/${brand.split("-")[0]}.svg`);
}

/**
 * A gift's card (1200 x 630 PNG), its link's preview on WhatsApp, X and Facebook and the picture on its page: the
 * amount, the network, who sent it and their message, the store, and a Claim button (or what became of it). As private
 * as the link itself; kept 10 minutes, as its state changes once claimed. The store's logo leads it (BitoCard's mark on
 * bitocard.com's Bitocard Gifts), and a sender's banner, when they added one, fills it behind a navy veil.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const gift = await giftView(token);
  if (!gift) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const own = isBitoGift(gift.store);
  const [fonts, mark, storeLogo, background] = await Promise.all([loadFonts(), icon(gift), giftCardLogo(gift.store.logo_url), giftCardBackground(gift.background_url)]);
  const logo = storeLogo ?? (own ? await png("bitocard-mark.png") : null);
  // The store's brand: its colour leads the card, and its logo sits beside its name (a reseller's, never BitoCard's on their store).
  const color = giftCardColor(gift.store.color);
  const placed = background ? bannerPlacement(background.width, background.height) : null;
  const lines = giftCardLines(gift);
  const response = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: `linear-gradient(135deg, ${color} 0%, ${color} 35%, #ff2382 140%)`, color: "#ffffff", fontFamily: "Inter, Noto Sans, sans-serif" }}>
        {background ? (
          // The whole picture, as big as fits against the right edge, never cropped; the store's colours fill the rest.
          // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img elements
          <img src={background.src} alt="" width={placed!.width} height={placed!.height} style={{ position: "absolute", ...placed! }} />
        ) : null}
        {background ? <div style={{ display: "flex", position: "absolute", top: 0, left: 0, width: 1200, height: 630, background: placed!.width >= 1100 ? "linear-gradient(90deg, rgba(7,15,76,0.88) 0%, rgba(7,15,76,0.62) 55%, rgba(7,15,76,0.35) 100%)" : `linear-gradient(90deg, ${color} 0%, ${color} ${Math.round((placed!.left / 1200) * 100)}%, rgba(7,15,76,0.55) ${Math.min(100, Math.round((placed!.left / 1200) * 100) + 18)}%, rgba(7,15,76,0.15) 100%)` }} /> : null}
        <div style={{ display: "flex", position: "relative", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", padding: "56px 64px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 30, fontWeight: 800 }}>
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img elements
              <img src={logo} alt="" width={56} height={56} style={{ borderRadius: 14, background: "#ffffff", padding: 6, objectFit: "contain" }} />
            ) : null}
            {gift.store.name}
          </div>
          <div style={{ display: "flex", padding: "10px 22px", borderRadius: 30, background: "rgba(255,255,255,0.16)", fontSize: 22, fontWeight: 800, letterSpacing: 3, textTransform: "uppercase" }}>{giftCardTag(gift.store)}</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
          {mark ? (
            // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img elements
            <img src={mark} alt="" width={150} height={150} style={{ borderRadius: 32, background: "#ffffff", padding: 18 }} />
          ) : (
            <div style={{ display: "flex", width: 150, height: 150, borderRadius: 32, background: "#ffffff", color: "#070f4c", alignItems: "center", justifyContent: "center", fontSize: 40, fontWeight: 800 }}>{lines.badge}</div>
          )}
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 96, fontWeight: 800, letterSpacing: -3, lineHeight: 1 }}>{lines.amount}</div>
            <div style={{ display: "flex", marginTop: 10, fontSize: 38, fontWeight: 600, color: "#ffd1e8" }}>{lines.title}</div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 32 }}>
          <div style={{ display: "flex", flexDirection: "column", maxWidth: 700 }}>
            <div style={{ display: "flex", fontSize: 30, fontWeight: 800 }}>{lines.from}</div>
            {lines.message ? <div style={{ display: "flex", marginTop: 8, fontSize: 26, fontWeight: 600, color: "#dbe1ff" }}>{lines.message}</div> : null}
          </div>
          <div style={{ display: "flex", padding: "20px 40px", borderRadius: 20, background: lines.ended ? "rgba(255,255,255,0.2)" : "#ff2382", fontSize: 34, fontWeight: 800 }}>{lines.button}</div>
        </div>
      </div>
        </div>
    ),
    { ...ogImageSize, fonts },
  );
  response.headers.set("cache-control", "public, max-age=600");
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set("x-robots-tag", "noindex");
  return response;
}
