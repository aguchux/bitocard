import sharp from "sharp";
import { drawGiftCard } from "@/lib/gift-card-image";
import { giftView } from "@/lib/gifts";

/** WhatsApp shows no preview for an image over about 300 KB; a card with a photo behind it is far more as a PNG. */
const previewMaxBytes = 290_000;

/**
 * A gift's card as a JPEG (1200 × 630), the picture its link preview uses on WhatsApp, X, Facebook and Telegram: the
 * same drawing as `card.png`, saved as a JPEG and stepped down in quality until it fits under `previewMaxBytes`.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const gift = await giftView(token);
  if (!gift) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const png = Buffer.from(await (await drawGiftCard(gift)).arrayBuffer());
  let jpeg = png;
  for (const quality of [84, 74, 62, 50]) {
    jpeg = await sharp(png).flatten({ background: "#070f4c" }).jpeg({ quality, mozjpeg: true, chromaSubsampling: "4:2:0" }).toBuffer();
    if (jpeg.length <= previewMaxBytes) break;
  }
  return new Response(new Uint8Array(jpeg), {
    headers: {
      "content-type": "image/jpeg",
      "content-length": String(jpeg.length),
      "cache-control": "public, max-age=600",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    },
  });
}
