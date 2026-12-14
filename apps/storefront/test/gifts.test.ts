// Gifts (docs/BITOCARD_GIFTS_PLAN.md): sending airtime by link (the price first, then the terms and sending exactly
// it), claiming it to a number, the gift's drawn card, and its pages kept out of search.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { GiftClaimView } from "@/lib/gifts";
import { setRequest } from "./request";

const redirect = vi.fn((url: string) => {
  throw new Error(`redirect:${url}`);
});
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirect(url), notFound: () => { throw new Error("not-found"); }, useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { sendGift, claimGift, addGiftFunds, sendGiftClaimCode } = await import("@/lib/gift-actions");
const { cardMoney, giftCardLines } = await import("@/lib/gift-card");
const { giftView, giftTokenOf } = await import("@/lib/gifts");
const { signUp } = await import("@/lib/account-actions");
const { ClaimForm } = await import("@/components/app/gifts/claim-form");
const { SendGiftForm } = await import("@/components/app/gifts/send-form");
const robots = (await import("@/app/robots")).default;
const { giftHref } = await import("@/components/store/product-detail");

type Call = [string, RequestInit & { headers: Record<string, string> }];
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const bodyOf = (call: Call) => JSON.parse(String(call[1].body));
const token = `bcg_${"a".repeat(22)}`;
const view: GiftClaimView = {
  object: "gift_claim_view" as const,
  kind: "airtime" as const,
  visibility: "public" as const,
  status: "open" as const,
  country: "NG",
  network: "mtn",
  product: null,
  face_value: 200_000,
  face_currency: "NGN",
  sender_name: "Chidi O.",
  message: "Happy birthday!",
  store: { name: "BitoCard", subdomain: "bitocard" },
  expires_at: "2026-12-31T00:00:00.000Z",
  claimed_at: null,
  claimed_by_you: false,
  phone: null,
  email: null,
  needs_funds: false,
  failure_reason: null,
  giveaway: null,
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

describe("data and gift card gifts", () => {
  test("a data plan is sent without an amount; a gift card with its value, cents and all", async () => {
    const fetch = vi.fn(async () => reply({ object: "gift_preview", amount: 5_000_000, currency: "NGN", terms_version: "2026-12-01" }, 201));
    vi.stubGlobal("fetch", fetch);
    const plan = "11111111-2222-4333-8444-555566667777";
    await sendGift({}, form({ kind: "data", visibility: "public", product_id: plan, country: "NG" }));
    await sendGift({}, form({ kind: "gift_card", visibility: "public", product_id: plan, country: "NG", amount: "25.50" }));
    const calls = fetch.mock.calls as unknown as Call[];
    expect(bodyOf(calls[0])).toEqual({ kind: "data", visibility: "public", product_id: plan, preview: true });
    expect(bodyOf(calls[1])).toEqual({ kind: "gift_card", visibility: "public", product_id: plan, amount: 2550, preview: true });
    expect(await sendGift({}, form({ kind: "gift_card", visibility: "public", product_id: plan, country: "NG", amount: "abc" }))).toEqual({ error: "Choose the value.", field: "amount" });
    expect(await sendGift({}, form({ kind: "data", visibility: "public", product_id: "", country: "NG" }))).toEqual({ error: "Choose the data plan.", field: "product_id" });
  });

  test("a gift card is claimed to an email; signed in, the account's own is used when none is typed", async () => {
    const fetch = vi.fn(async () => reply({ ...view, kind: "gift_card", status: "claimed", email: "ada@example.com" }));
    vi.stubGlobal("fetch", fetch);
    expect(await claimGift({}, form({ token, email: "", signed_in: "0" }))).toEqual({ error: "Enter the email address to send the gift card to.", field: "email" });
    await claimGift({}, form({ token, email: "ada@example.com", signed_in: "0" }));
    await claimGift({}, form({ token, email: "", signed_in: "1" }));
    const calls = fetch.mock.calls as unknown as Call[];
    expect(bodyOf(calls[0])).toEqual({ email: "ada@example.com" });
    expect(bodyOf(calls[1])).toEqual({});
  });

  test("the claim form asks a gift card's email, and says when the gift waits for its sender", () => {
    const card = { ...view, kind: "gift_card" as const, network: null, product: { name: "Amazon US", brand: "amazon-us" } };
    expect(renderToStaticMarkup(createElement(ClaimForm, { token, gift: card }))).toContain("Your email address");
    expect(renderToStaticMarkup(createElement(ClaimForm, { token, gift: card, signedIn: true }))).toContain("account&#x27;s email");
    expect(renderToStaticMarkup(createElement(ClaimForm, { token, gift: { ...card, needs_funds: true } }))).toContain("being updated by its sender");
    expect(renderToStaticMarkup(createElement(ClaimForm, { token, gift: { ...card, status: "claimed", claimed_by_you: true, email: "ada@example.com" } as never }))).toContain("Sent to ada@example.com");
  });

  test("adding funds: the amount first, then exactly that", async () => {
    const id = "9a6a1c2e-1111-4222-8333-444455556666";
    vi.stubGlobal("fetch", vi.fn(async () => reply({ object: "gift_funds_preview", amount: 1000, currency: "NGN" })));
    expect(await addGiftFunds({}, form({ id }))).toEqual({ needed: { amount: 1000, currency: "NGN" } });
    const fetch = vi.fn(async () => reply({ object: "gift", id }));
    vi.stubGlobal("fetch", fetch);
    expect(await addGiftFunds({}, form({ id, expected: "1000" }))).toEqual({});
    expect(bodyOf((fetch.mock.calls as unknown as Call[])[0])).toEqual({ expected_amount: 1000 });
  });

  test("Send as a gift starts from gift cards, data plans and airtime", () => {
    expect(giftHref({ id: "p1", key: "gift_cards:US:amazon-us", category: "gift_cards", denomination_type: "fixed" })).toBe("/account/gifts/new?card=gift_cards%3AUS%3Aamazon-us");
    expect(giftHref({ id: "p2", key: "data:NG:mtn:1gb", category: "data", denomination_type: "fixed" })).toBe("/account/gifts/new?kind=data&product=p2");
    expect(giftHref({ id: "p3", key: "bills:NG:x", category: "bills", denomination_type: "range" })).toBeNull();
  });

  test("the card names the plan or the gift card", () => {
    expect(giftCardLines({ ...view, kind: "data", product: { name: "MTN 1GB 30 days", brand: "mtn" } }).title).toBe("MTN 1GB 30 days");
    expect(giftCardLines({ ...view, kind: "gift_card", network: null, face_currency: "USD", face_value: 2500, product: { name: "Amazon US", brand: "amazon-us" } })).toMatchObject({ title: "Amazon US", amount: "$25", badge: "AM" });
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
    expect(cardMoney(200_000, "NGN")).toBe("₦2,000");
    expect(cardMoney(150, "GHS")).toMatch(/^GH₵\s?1\.50$/);
    const lines = giftCardLines({ ...view, message: "x".repeat(100) });
    expect(lines.amount).toBe("₦2,000");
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

  test("the preview stays a PNG under WhatsApp's limit, even with a busy photo behind the card; the JPEG is never progressive", async () => {
    const sharp = (await import("sharp")).default;
    // A photo of pure noise: the hardest picture there is to compress.
    const noise = Buffer.alloc(900 * 1100 * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
    const photo = await sharp(noise, { raw: { width: 900, height: 1100, channels: 3 } }).png().toBuffer();
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const address = String(input);
      if (address.startsWith("http://api.test")) return reply({ ...view, background_url: "https://media.test/banner.png" });
      if (address === "https://media.test/banner.png") return new Response(new Uint8Array(photo), { headers: { "content-type": "image/png" } });
      return real(input, init);
    }));
    // The preview's address, card.png: too heavy as a full PNG with this photo, so the same picture in 256 colours.
    const { GET } = await import("@/app/g/[token]/card.png/route");
    const res = await GET(new Request(`https://bitocard.com/g/${token}/card.png`), { params: Promise.resolve({ token }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.length).toBeLessThanOrEqual(290_000);
    expect(await sharp(bytes).metadata()).toMatchObject({ format: "png", width: 1200, height: 630 });
    // Resized on request, whole: 600 wide keeps the card's shape; an odd width rounds up to an offered one.
    const jpg = (await import("@/app/g/[token]/card.jpg/route")).GET;
    const small = await jpg(new Request(`https://bitocard.com/g/${token}/card.jpg?w=600`), { params: Promise.resolve({ token }) });
    expect(await sharp(Buffer.from(await small.arrayBuffer())).metadata()).toMatchObject({ format: "jpeg", width: 600, height: 315, isProgressive: false });
    const { previewWidth } = await import("@/lib/gift-card");
    expect([previewWidth(null), previewWidth("250"), previewWidth("700"), previewWidth("5000"), previewWidth("abc")]).toEqual([1200, 300, 800, 1200, 1200]);
  }, 30_000);

  test("the link preview names the gift, uses full addresses on the store's own host, and leads with the JPEG", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ ...view, message: "Happy birthday!" })));
    setRequest({ host: "bitocard.com" }, {});
    const { generateMetadata } = await import("@/app/g/[token]/page");
    const meta = await generateMetadata({ params: Promise.resolve({ token }) });
    const og = meta.openGraph as { url: string; siteName: string; images: Array<{ url: string; type: string; width: number }> };
    expect(og.url).toMatch(new RegExp(`^https?://[^/]+/g/${token}$`));
    expect(og.siteName).toBe("Bitocard Gift");
    expect(og.images[0]).toMatchObject({ url: `${og.url}/card.png`, width: 1200 });
    expect(og.images).toHaveLength(1);
    expect(meta.description).toContain("Happy birthday!");
    expect((meta.twitter as { card: string }).card).toBe("summary_large_image");
    expect(meta.robots).toMatchObject({ index: false, follow: false });
  });

  test("gift links are never crawled", () => {
    const rules = robots().rules as { disallow: string[] };
    expect(rules.disallow).toContain("/g/");
  });
});

describe("the store's brand on the card", () => {
  test("its colour only as a hex colour; its logo only an https PNG or JPEG, else nothing", async () => {
    const { giftCardColor, giftCardLogo } = await import("@/lib/gift-card");
    expect(giftCardColor("#12AB34")).toBe("#12AB34");
    expect(giftCardColor("red; background:url(x)")).toBe("#070f4c");
    expect(giftCardColor(undefined)).toBe("#070f4c");
    expect(await giftCardLogo("http://example.com/logo.png")).toBeNull();
    expect(await giftCardLogo(null)).toBeNull();
    const original = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } })) as typeof fetch;
      expect(await giftCardLogo("https://cdn.example.com/logo.png")).toBe("data:image/png;base64,iVBORw==");
      globalThis.fetch = vi.fn(async () => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } })) as typeof fetch;
      expect(await giftCardLogo("https://cdn.example.com/logo.svg")).toBeNull();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("Bitocard Gift banners and branding", () => {
  test("a banner is the picture's middle square (630 × 630 at most, fading into the card); too small is refused before it is sent", async () => {
    const { bannerCrop, bannerProblem, bannerSize, bannerMaxBytes } = await import("@/lib/gift-banner");
    expect(bannerSize).toEqual({ width: 630, height: 630 });
    expect(bannerMaxBytes).toBeLessThanOrEqual(150_000);
    expect(bannerCrop(1200, 630)).toEqual({ x: 285, y: 0, size: 630 });
    expect(bannerCrop(1080, 1350)).toEqual({ x: 0, y: 135, size: 1080 });
    expect(bannerCrop(630, 630)).toEqual({ x: 0, y: 0, size: 630 });
    expect(bannerProblem(400, 900)).toBeNull();
    expect(bannerProblem(1200, 300)).toMatch(/too small/);
  });

  test("the banner is sent with the gift only as an upload's id", async () => {
    const preview = { object: "gift_preview", amount: 194_000, currency: "NGN", face_value: 200_000, face_currency: "NGN", expires_at: "2026-12-31T00:00:00.000Z", terms_version: "2026-12-01" };
    const fetch = vi.fn(async () => reply(preview, 201));
    vi.stubGlobal("fetch", fetch);
    const product = "11111111-2222-4333-8444-555566667777";
    const banner = "9a6a1c2e-1111-4222-8333-444455556666";
    await sendGift({}, form({ visibility: "public", product_id: product, country: "NG", amount: "2000", background_id: banner }));
    expect(bodyOf((fetch.mock.calls as unknown as Call[])[0])).toMatchObject({ background_id: banner });
    await sendGift({}, form({ visibility: "public", product_id: product, country: "NG", amount: "2000", background_id: "https://evil.example/x.png" }));
    expect(bodyOf((fetch.mock.calls as unknown as Call[])[1])).not.toHaveProperty("background_id");
  });

  test("bitocard.com's card says Bitocard Gift; a reseller's never does; banners only https images", async () => {
    const { giftCardBackground, giftCardTag, isBitoGift } = await import("@/lib/gift-card");
    expect(giftCardTag({ subdomain: "bitocard" })).toBe("Bitocard Gift");
    expect(isBitoGift({ subdomain: "acme" })).toBe(false);
    expect(giftCardTag({ subdomain: "acme" })).toBe("A gift for you");
    expect(await giftCardBackground("http://media.example/b.jpg")).toBeNull();
    const original = globalThis.fetch;
    try {
      // A JPEG's start and its start-of-frame segment (SOF0): 960 wide, 1200 high.
      const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0xb0, 0x03, 0xc0, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
      globalThis.fetch = vi.fn(async () => new Response(jpeg, { headers: { "content-type": "image/jpeg" } })) as typeof fetch;
      expect(await giftCardBackground("https://media.example/b.jpg")).toMatchObject({ src: expect.stringMatching(/^data:image\/jpeg;base64,\/9j\//), width: 960, height: 1200 });
    } finally {
      globalThis.fetch = original;
    }
  });

  test("the send form offers a banner", () => {
    const html = renderToStaticMarkup(createElement(SendGiftForm, { country: "NG", currency: "NGN", balance: null, maxDays: 30, defaultDays: 7 }));
    expect(html).toContain("Banner (optional)");
    expect(html).toContain('name="background_id"');
  });
});

// Phase 5: giveaways (one link, many claims) and signing up through a gift's link (its sender's referral).
describe("giveaways", () => {
  test("how many people is sent as claims (1 is an ordinary gift); a giveaway never names an email", async () => {
    const fetch = vi.fn(async () => reply({ object: "gift_preview", amount: 300_000, currency: "NGN", terms_version: "2026-12-01", claims: 3, per_claim: 100_000 }, 201));
    vi.stubGlobal("fetch", fetch);
    await sendGift({}, form({ visibility: "public", product_id: "", country: "NG", amount: "1000", claims: "3" }));
    await sendGift({}, form({ visibility: "public", product_id: "", country: "NG", amount: "1000", claims: "1" }));
    const calls = fetch.mock.calls as unknown as Call[];
    expect(bodyOf(calls[0])).toEqual({ kind: "airtime", visibility: "public", country: "NG", amount: 100_000, claims: 3, preview: true });
    expect(bodyOf(calls[1])).not.toHaveProperty("claims");
    expect(await sendGift({}, form({ visibility: "private", product_id: "", country: "NG", amount: "1000", claims: "3", recipient_email: "a@example.com" }))).toEqual({ error: "A giveaway is for many people: leave the email empty.", field: "recipient_email" });
    expect(await sendGift({}, form({ visibility: "public", product_id: "", country: "NG", amount: "1000", claims: "0" }))).toEqual({ error: "Choose how many people can claim it.", field: "claims" });
  });

  test("a From of the sender's own is sent (spaces tidied), drawn large on the card; empty sends none", async () => {
    const fetch = vi.fn(async () => reply({ object: "gift_preview", amount: 100_000, currency: "NGN", terms_version: "2026-12-01" }, 201));
    vi.stubGlobal("fetch", fetch);
    await sendGift({}, form({ visibility: "public", product_id: "", country: "NG", amount: "1000", from_name: "  Okpogho   Kingdom " }));
    await sendGift({}, form({ visibility: "public", product_id: "", country: "NG", amount: "1000", from_name: "   " }));
    const calls = fetch.mock.calls as unknown as Call[];
    expect(bodyOf(calls[0]).from_name).toBe("Okpogho Kingdom");
    expect(bodyOf(calls[1])).not.toHaveProperty("from_name");
    expect(giftCardLines({ ...view, sender_name: "Okpogho Kingdom" }).sender).toBe("Okpogho Kingdom");
    const html = renderToStaticMarkup(createElement(SendGiftForm, { country: "NG", currency: "NGN", balance: null, maxDays: 30, defaultDays: 7 }));
    expect(html).toContain('name="from_name"');
  });

  test("the claim form shows places left, this claim's outcome, and when every place is taken", () => {
    const giveaway: GiftClaimView = { ...view, giveaway: { claims: 100, left: 12, delivered: 88, per_claim: 200_000 } };
    const render = (gift: GiftClaimView, claimed = false) => renderToStaticMarkup(createElement(ClaimForm, { token, gift: { ...gift, claimed_by_you: claimed } }));
    expect(render(giveaway)).toContain("12 of 100 left");
    expect(render(giveaway)).toContain("Claim gift");
    expect(render(giveaway, true)).toContain("has been delivered");
    expect(render({ ...giveaway, giveaway: { ...giveaway.giveaway!, left: 0 } })).toContain("Every place is taken");
    expect(render({ ...giveaway, status: "claimed" } as never)).toContain("Everyone this giveaway was for has claimed it");
  });

  test("a gift card giveaway asks the claimer's number and the code texted to it, and sends both with the claim", async () => {
    const card: GiftClaimView = { ...view, kind: "gift_card", network: null, country: "US", product: { name: "Amazon US", brand: "amazon-us" }, giveaway: { claims: 3, left: 3, delivered: 0, per_claim: 100 }, confirm_number: true, number_country: "NG" };
    const html = renderToStaticMarkup(createElement(ClaimForm, { token, gift: card }));
    expect(html).toContain("One claim per mobile number");
    expect(html).toContain("Text me a code");
    expect(html).toContain('name="confirm_number"');
    expect(renderToStaticMarkup(createElement(ClaimForm, { token, gift: { ...card, confirm_number: false } }))).not.toContain("Text me a code");

    const fetch = vi.fn(async () => reply({ ...card, your_claim: "delivered" }));
    vi.stubGlobal("fetch", fetch);
    expect(await claimGift({}, form({ token, email: "ada@example.com", signed_in: "0", confirm_number: "1", phone: "", code: "" }))).toEqual({ error: "Enter your mobile number.", field: "phone" });
    expect(await claimGift({}, form({ token, email: "ada@example.com", signed_in: "0", confirm_number: "1", phone: "+2348031234567", code: "12" }))).toEqual({ error: "Enter the 6-digit code we texted to your number.", field: "code" });
    await claimGift({}, form({ token, email: "ada@example.com", signed_in: "0", confirm_number: "1", phone: "+2348031234567", code: "123 456" }));
    const calls = fetch.mock.calls as unknown as Call[];
    expect(bodyOf(calls[0])).toEqual({ email: "ada@example.com", phone: "+2348031234567", code: "123456" });
  });

  test("the code is asked for the claimer's number; a number that has claimed is told so", async () => {
    const fetch = vi.fn(async () => reply({ object: "gift_claim_code", phone: "+2348031234567", expires_at: "2026-12-14T10:10:00Z" }));
    vi.stubGlobal("fetch", fetch);
    expect(await sendGiftClaimCode("bcg_short", "+2348031234567")).toEqual({ error: "This link is not valid." });
    expect(await sendGiftClaimCode(token, "+2348031234567")).toEqual({ sent: true });
    const call = (fetch.mock.calls as unknown as Call[])[0]!;
    expect(call[0]).toBe(`http://api.test/v1/store/gifts/claim/${token}/code`);
    expect(bodyOf(call)).toEqual({ phone: "+2348031234567" });
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: { code: "giveaway_already_claimed", message: "This number has already claimed from this giveaway.", param: "phone" } }, 409)));
    expect(await sendGiftClaimCode(token, "+2348031234567")).toEqual({ error: "This number has already claimed from this giveaway.", field: "phone" });
  });

  test("signing up from a gift's page sends its token; any other page sends none", async () => {
    expect(giftTokenOf(`/g/${token}`)).toBe(token);
    expect(giftTokenOf(`/g/${token}/card.png`)).toBeNull();
    expect(giftTokenOf("/account")).toBeNull();
    const fetch = vi.fn(async () => reply({ error: { message: "Nope", param: "email" } }, 400));
    vi.stubGlobal("fetch", fetch);
    setRequest({ host: "bitocard.com" }, {});
    await signUp({}, form({ name: "Ada Obi", email: "ada@example.com", password: "correct horse battery", country: "NG", next: `/g/${token}` }));
    await signUp({}, form({ name: "Ada Obi", email: "ada@example.com", password: "correct horse battery", country: "NG", next: "/account" }));
    const calls = (fetch.mock.calls as unknown as Call[]).filter(call => String(call[0]).endsWith("/v1/store/account/signup"));
    expect(bodyOf(calls[0]).gift_token).toBe(token);
    expect(bodyOf(calls[1])).not.toHaveProperty("gift_token");
  });
});
