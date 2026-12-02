import { previewWidth } from "@/lib/gift-card";
import { previewImage, previewResponse } from "@/lib/gift-card-image";
import { giftView } from "@/lib/gifts";

/**
 * A gift's card (1200 × 630, or `?w=300|600|800` scaled whole), its page's picture and its link preview: the PNG while
 * it fits under WhatsApp's limit (a card without a photo always does), else a baseline JPEG that does (a card with a
 * photo behind it). As private as the link itself.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const gift = await giftView(token);
  if (!gift) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  return previewResponse(await previewImage(gift, previewWidth(new URL(request.url).searchParams.get("w")), "png"));
}
