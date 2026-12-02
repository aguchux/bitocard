import { previewWidth } from "@/lib/gift-card";
import { previewImage, previewResponse } from "@/lib/gift-card-image";
import { giftView } from "@/lib/gifts";

/** A gift's card as a baseline JPEG under WhatsApp's limit (`?w=` scales it whole), for anything that wants a JPEG. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const gift = await giftView(token);
  if (!gift) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  return previewResponse(await previewImage(gift, previewWidth(new URL(request.url).searchParams.get("w")), "jpeg"));
}
