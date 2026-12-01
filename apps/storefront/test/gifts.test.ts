// Gifts (docs/BITOCARD_GIFTS_PLAN.md): sending airtime by link (the price first, then the terms and sending exactly
// it), claiming it to a number, the gift's drawn card, and its pages kept out of search.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setRequest } from "./request";

const redirect = vi.fn((url: string) => {
  throw new Error(`redirect:${url}`);
});
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url), notFound: () => { throw new Error("not-found"); }, useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { sendGift, claimGift } = await import("@/lib/gift-actions");
const { cardMoney, giftCardLines } = await import("@/lib/gift-card");
const { giftView } = await import("@/lib/gifts");
const { ClaimForm } = await import("@/components/app/gifts/claim-form");
const { SendGiftForm } = await import("@/components/app/gifts/send-form");
const robots = (await import("@/app/robots")).default;

type Call = [string, RequestInit & { headers: Record<string, string> }];
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const bodyOf = (call: Call) => JSON.parse(String(call[1].body));
const token = `bcg_${"a".repeat(22)}`;
const view = {
  object: "gift_claim_view" as const,
  kind: "airtime" as const,
  visibility: "public" as const,
  status: "open" as const,
  country: "NG",
  network: "mtn",
  face_value: 200_000,
  face_currency: "NGN",
  sender_name: "Chidi O.",
  message: "Happy birthday!",
  store: { name: "BitoCard", subdomain: "bitocard" },
  expires_at: "2026-12-31T00:00:00.000Z",
  claimed_at: null,
  claimed_by_you: false,
  phone: null,
  failure_reason: null,
};

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  vi.stubEnv("STOREFRONT_URL", "https://bitocard.com");
  setRequest({ host: "bitocard.com" }, { bc_customer: "bcc_session" });
  redirect.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("sending a gift", () => {
  test("the price first, then the terms, then sending exactly that price; the gift's page opens", async () => {
    const preview = { object: "gift_preview", amount: 194_000, currency: "NGN", face_value: 200_000, face_currency: "NGN", expires_at: "2026-12-31T00:00:00.000Z", terms_version: "2026-12-01" };
    const fetch = vi.fn(async (_url: string, init: RequestInit) => (JSON.parse(String(init.body)).preview ? reply(preview, 201) : reply({ object: "gift", id: "9a6a1c2e-1111-4222-8333-444455556666" }, 201)));
    vi.stubGlobal("fetch", fetch);
    const product = "11111111-2222-4333-8444-555566667777";
    const first = await sendGift({}, form({ visibility: "public", product_id: product, country: "NG", amount: "2000", message: "Enjoy" }));
    expect(first.estimate?.amount).toBe(194_000);
    expect(bodyOf((fetch.mock.calls as unknown as Call[])[0])).toEqual({ kind: "airtime", visibility: "public", product_id: product, amount: 200_000, message: "Enjoy", preview: true });

    const noTerms = await sendGift(first, form({ visibility: "public", product_id: product, country: "NG", amount: "2000", expected: "194000", terms_version: "2026-12-01" }));
    expect(noTerms).toEqual({ error: "Tick that you accept the gift terms.", field: "terms" });

    await expect(sendGift(first, form({ visibility: "public", product_id: product, country: "NG", amount: "2000", expected: "194000", terms_version: "2026-12-01", terms: "on" }))).rejects.toThrow(
      "redirect:/account/gifts/9a6a1c2e-1111-4222-8333-444455556666?sent=1",
    );
    expect(bodyOf((fetch.mock.calls as unknown as Call[])[1])).toEqual({ kind: "airtime", visibility: "public", product_id: product, amount: 200_000, expected_amount: 194_000, terms_version: "2026-12-01" });
  });

  test("any network sends the country; a private gift may name one email, a public one never does", async () => {
    const fetch = vi.fn(async () => reply({ object: "gift_preview", amount: 200_000, currency: "NGN", terms_version: "2026-12-01" }, 201));
    vi.stubGlobal("fetch", fetch);
    await sendGift({}, form({ visibility: "private", product_id: "", country: "ng", amount: "2000", recipient_email: "ada@example.com" }));
    await sendGift({}, form({ visibility: "public", product_id: "", country: "NG", amount: "2000", recipient_email: "ada@example.com" }));
    const calls = fetch.mock.calls as unknown as Call[];
    expect(bodyOf(calls[0])).toEqual({ kind: "airtime", visibility: "private", country: "NG", amount: 200_000, recipient_email: "ada@example.com", preview: true });
    expect(bodyOf(calls[1])).toEqual({ kind: "airtime", visibility: "public", country: "NG", amount: 200_000, preview: true });
  });

  test("the form offers any network and each network on sale, and who can claim it", () => {
    const html = renderToStaticMarkup(
      createElement(SendGiftForm, { networks: [{ product_id: "p1", brand: "mtn", name: "MTN" }], country: "NG", currency: "NGN", balance: 0, maxDays: 90, defaultDays: 30 }),
    );
    expect(html).toContain("Any network");
    expect(html).toContain("MTN");
    expect(html).toContain("Anyone with the link");
    expect(html).toContain("Signed-in people only");
    expect(html).toContain("See the price");
  });
});

describe("claiming a gift", () => {
  test("a bad link is never sent on; the number is required", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await claimGift({}, form({ token: "bcg_short", phone: "+2348031234567" }))).toEqual({ error: "This link is not valid." });
    expect(await claimGift({}, form({ token, phone: "" }))).toEqual({ error: "Enter the mobile number to send it to.", field: "phone" });
    expect(await giftView("../../v1/admin")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  test("claims to the number, and refusals are shown on the field they name", async () => {
    const fetch = vi.fn(async () => reply({ ...view, status: "claiming", phone: "+2348031234567" }));
    vi.stubGlobal("fetch", fetch);
    const done = await claimGift({}, form({ token, phone: "+2348031234567" }));
    expect(done.claimed?.status).toBe("claiming");
    const call = (fetch.mock.calls as unknown as Call[])[0];
    expect(call[0]).toBe(`http://api.test/v1/store/gifts/claim/${token}`);
    expect(bodyOf(call)).toEqual({ phone: "+2348031234567" });

    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: { type: "invalid_request_error", code: "network_mismatch", message: "This gift is for MTN numbers. Enter one on that network.", param: "phone" } }, 400)));
    expect(await claimGift({}, form({ token, phone: "+2348021234567" }))).toEqual({ error: "This gift is for MTN numbers. Enter one on that network.", field: "phone" });
  });

  test("the claim form shows each state: open, being sent, delivered, ended", () => {
    const render = (gift: typeof view) => renderToStaticMarkup(createElement(ClaimForm, { token, gift }));
    expect(render(view)).toContain("Claim gift");
    expect(render(view)).toContain("cannot be taken back");
    expect(render({ ...view, status: "claiming" } as never)).toContain("Sending your airtime");
    expect(render({ ...view, status: "claimed" } as never)).toContain("This gift has been claimed");
    expect(render({ ...view, status: "claimed", claimed_by_you: true, phone: "+2348031234567" } as never)).toContain("Sent to +2348031234567");
    expect(render({ ...view, status: "expired" } as never)).toContain("can no longer be claimed");
  });
});

describe("the gift's card and its pages", () => {
  test("the card writes money with the currency's code and cuts a long message", () => {
    expect(cardMoney(200_000, "NGN")).toBe("NGN 2,000");
    expect(cardMoney(150, "GHS")).toBe("GHS 1.50");
    const lines = giftCardLines({ ...view, message: "x".repeat(100) });
    expect(lines.amount).toBe("NGN 2,000");
    expect(lines.title).toBe("MTN airtime");
    expect(lines.button).toBe("Claim");
    expect(lines.message!.length).toBeLessThanOrEqual(71);
    expect(giftCardLines({ ...view, network: null, status: "claimed" })).toMatchObject({ title: "Airtime, any network", button: "Claimed", ended: true });
  });

  test("the card route draws a PNG for a real gift, and nothing for an unknown one", async () => {
    // Only the API is answered here: the image library fetches its own files.
    const real = globalThis.fetch;
    const api = (answer: () => Response) => vi.fn(async (input: string | URL | Request, init?: RequestInit) => (String(input).startsWith("http://api.test") ? answer() : real(input, init)));
    vi.stubGlobal("fetch", api(() => reply(view)));
    const { GET } = await import("@/app/g/[token]/card.png/route");
    const res = await GET(new Request(`https://bitocard.com/g/${token}/card.png`), { params: Promise.resolve({ token }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(1, 4)].map(code => String.fromCharCode(code)).join("")).toBe("PNG");

    vi.stubGlobal("fetch", api(() => reply({ error: { type: "not_found_error", code: "resource_missing", message: "No such gift." } }, 404)));
    const missing = await GET(new Request(`https://bitocard.com/g/${token}/card.png`), { params: Promise.resolve({ token }) });
    expect(missing.status).toBe(404);
  });

  test("gift links are never crawled", () => {
    const rules = robots().rules as { disallow: string[] };
    expect(rules.disallow).toContain("/g/");
  });
});
