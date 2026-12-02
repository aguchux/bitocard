import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { loadFonts, ogImageSize } from "@bitocard/ui/og-image";
import { networkIcon } from "@/lib/airtime-rules";
import { giftCardBackground, giftCardColor, giftCardLines, giftCardLogo, giftCardTag, isBitoGift } from "@/lib/gift-card";
import type { GiftClaimView } from "@/lib/gifts";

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

/** The banner's square on the card's right edge: the card's full height. */
export const bannerSquare = 630;

/** "#070f4c" with an alpha, as rgba(): the card's colour fading out over the banner. */
function rgba(hex: string, alpha: number) {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
}

/**
 * A gift's card (1200 x 630 PNG), its link's preview on WhatsApp, X and Facebook and the picture on its page: the
 * amount, the network, who sent it and their message, the store, and a Claim button (or what became of it). As private
 * as the link itself; kept 10 minutes, as its state changes once claimed. The store's logo leads it (BitoCard's mark on
 * bitocard.com's Bitocard Gifts), and a sender's banner, when they added one, is a 630 × 630 square on its right
 * edge fading into the card's colour.
 */
export async function drawGiftCard(gift: GiftClaimView) {
  const own = isBitoGift(gift.store);
  const [fonts, mark, storeLogo, background] = await Promise.all([loadFonts(), icon(gift), giftCardLogo(gift.store.logo_url), giftCardBackground(gift.background_url)]);
  const logo = storeLogo ?? (own ? await png("bitocard-mark.png") : null);
  // The store's brand: its colour leads the card, and its logo sits beside its name (a reseller's, never BitoCard's on their store).
  const color = giftCardColor(gift.store.color);
  const lines = giftCardLines(gift);
  const response = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: background ? color : `linear-gradient(135deg, ${color} 0%, ${color} 35%, #ff2382 140%)`, color: "#ffffff", fontFamily: "Inter, Noto Sans, sans-serif" }}>
        {background ? (
          // The banner: a 630 × 630 square against the right edge (cut to a square around its middle if it is not one),
          // fading into the card's colour on its left, so the words always sit on the plain colour.
          // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img elements
          <img src={background.src} alt="" width={bannerSquare} height={bannerSquare} style={{ position: "absolute", top: 0, left: 1200 - bannerSquare, width: bannerSquare, height: bannerSquare, objectFit: "cover" }} />
        ) : null}
        {background ? (
          <div style={{ display: "flex", position: "absolute", top: 0, left: 1200 - bannerSquare, width: bannerSquare, height: 630, background: `linear-gradient(90deg, ${rgba(color, 1)} 0%, ${rgba(color, 0.82)} 16%, ${rgba(color, 0.35)} 42%, ${rgba(color, 0)} 70%)` }} />
        ) : null}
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
            <div style={{ display: "flex", fontSize: 20, fontWeight: 800, letterSpacing: 3, textTransform: "uppercase", color: "#ffd1e8" }}>From</div>
            <div style={{ display: "flex", marginTop: 2, fontSize: 44, fontWeight: 800, letterSpacing: -1, lineHeight: 1.1, color: "#ff2382" }}>{lines.sender}</div>
            {lines.message ? <div style={{ display: "flex", marginTop: 8, fontSize: 26, fontWeight: 600, color: "#dbe1ff" }}>{lines.message}</div> : null}
          </div>
          <div style={{ display: "flex", padding: "20px 40px", borderRadius: 20, background: lines.ended ? "rgba(255,255,255,0.2)" : "#ff2382", fontSize: 34, fontWeight: 800 }}>{lines.button}</div>
        </div>
      </div>
        </div>
    ),
    { ...ogImageSize, fonts },
  );
  return response;
}

/** WhatsApp shows no preview, or only a small square, for an image over about 300 KB. */
export const previewMaxBytes = 290_000;

/**
 * The card for a link preview, whole (never cropped) at `width` × its 1200:630 height: a PNG when one fits under
 * `previewMaxBytes` (unless a JPEG is asked for; a heavy one tried again in 256 colours), else a baseline JPEG stepped down in quality until it fits. Never a
 * progressive JPEG: WhatsApp draws those as a small square beside the text instead of the full card.
 */
export async function previewImage(gift: GiftClaimView, width: number, prefer: "png" | "jpeg") {
  const png = Buffer.from(await (await drawGiftCard(gift)).arrayBuffer());
  const height = Math.round((width * 630) / 1200);
  const scaled = width === 1200 ? png : await sharp(png).resize(width, height, { fit: "contain", background: "#070f4c" }).png({ compressionLevel: 9 }).toBuffer();
  if (prefer === "png") {
    if (scaled.length <= previewMaxBytes) return { bytes: scaled, type: "image/png" };
    // A photo on the card makes the full PNG heavy: the same picture in at most 256 colours (dithered) is about a
    // quarter of it and looks the same, so the preview stays a PNG.
    const palette = await sharp(scaled).png({ palette: true, quality: 90, effort: 8, dither: 0.8 }).toBuffer();
    if (palette.length <= previewMaxBytes) return { bytes: palette, type: "image/png" };
  }
  let jpeg = scaled;
  for (const quality of [86, 76, 64, 52, 40]) {
    jpeg = await sharp(scaled).flatten({ background: "#070f4c" }).jpeg({ quality, progressive: false, mozjpeg: false, chromaSubsampling: "4:2:0" }).toBuffer();
    if (jpeg.length <= previewMaxBytes) break;
  }
  return { bytes: jpeg, type: "image/jpeg" };
}

/** The preview as a response: kept 10 minutes, never indexed, no Referer. */
export function previewResponse(image: { bytes: Buffer; type: string }) {
  return new Response(new Uint8Array(image.bytes), {
    headers: {
      "content-type": image.type,
      "content-length": String(image.bytes.length),
      "cache-control": "public, max-age=600",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    },
  });
}
