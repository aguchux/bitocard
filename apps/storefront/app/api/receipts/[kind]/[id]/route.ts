import { customerFetch } from "@/lib/customer";
import { receiptApiPath, type ReceiptKind } from "@/lib/receipts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The signed-in customer's receipt as a PDF (an order, a wallet top-up or a bank deposit), read through the API with
 * their session and downloaded, never cached. Anyone else's, or one not issued yet, is a plain message.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  const path = receiptApiPath(kind as ReceiptKind, id);
  if (!path || !uuid.test(id)) return new Response("Not found", { status: 404 });
  const res = await customerFetch("GET", path);
  if (!res?.ok) {
    const message = res?.status === 409 ? "This receipt is not ready yet: it is issued once the payment is complete." : res?.status === 401 ? "Sign in to download your receipt." : "This receipt could not be found.";
    return new Response(message, { status: res?.status ?? 502, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  return new Response(res.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": res.headers.get("content-disposition") ?? 'attachment; filename="receipt.pdf"',
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
    },
  });
}
