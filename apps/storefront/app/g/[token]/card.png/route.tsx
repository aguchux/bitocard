import { drawGiftCard } from "@/lib/gift-card-image";
import { giftView } from "@/lib/gifts";

/** A gift's card as a PNG (its page's picture); `card.jpg` is the same card for link previews. As private as the link. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const gift = await giftView(token);
  if (!gift) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const response = await drawGiftCard(gift);
  response.headers.set("cache-control", "public, max-age=600");
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set("x-robots-tag", "noindex");
  return response;
}
