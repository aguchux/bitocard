import { customerFetch } from "@/lib/customer";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

/**
 * A Bitocard Gift banner (multipart `file`, already scaled to 1200 pixels and compressed to about 300 KB in the browser), passed on to the API with the
 * customer's session, which checks it from its bytes, removes its metadata and stores it. Only this site's own pages may
 * call it (`Sec-Fetch-Site`); nothing is kept on this server.
 */
export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return json({ error: { message: "Add the banner from Send a gift on this store." } }, 403);
  if (Number(request.headers.get("content-length") ?? 0) > 1.5 * 1024 * 1024) return json({ error: { message: "The picture is larger than 1 MB. Choose a smaller one." } }, 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob) || !file.size) return json({ error: { message: "Choose a picture." } }, 400);
  const forward = new FormData();
  forward.set("file", file, "banner.jpg");
  const res = await customerFetch("POST", "/v1/store/gifts/backgrounds", forward);
  if (!res) return json({ error: { message: "We could not reach the store. Try again shortly." } }, 502);
  const body = (await res.json().catch(() => null)) as { id?: string; url?: string; error?: { message?: string } } | null;
  if (!res.ok || !body?.id) return json({ error: { message: body?.error?.message ?? "The banner could not be added. Try another picture." } }, res.status || 502);
  return json({ id: body.id, url: body.url });
}
