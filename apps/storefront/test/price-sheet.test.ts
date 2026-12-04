// Confirming a price: "See the price" asks for it, and the price is shown and paid in a sheet over the form (pulled up
// on phones, centred from tablets up), never below the form.
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), redirect: () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

describe("the price sheet", () => {
  test("is a sheet on phones and a centred dialog from tablets up, with its title and a close button", async () => {
    const { Sheet } = await import("../components/store/sheet");
    const html = renderToStaticMarkup(createElement(Sheet, { open: false, onClose: () => undefined, title: "Confirm your payment" } as ComponentProps<typeof Sheet>, "₦1,000"));
    expect(html).toMatch(/^<dialog/);
    expect(html).toContain("rounded-t-3xl");
    expect(html).toContain("sm:my-auto");
    expect(html).toContain("Confirm your payment");
    expect(html).toContain('aria-label="Close"');
  });

  test("the gift form asks for the price; the send button lives only in the sheet", async () => {
    const { SendGiftForm } = await import("../components/app/gifts/send-form");
    const html = renderToStaticMarkup(createElement(SendGiftForm, { networks: [{ product_id: "p1", brand: "mtn", name: "MTN" }], country: "NG", currency: "NGN", balance: 0, maxDays: 90, defaultDays: 30 }));
    expect(html).toContain("See the price of the airtime");
    expect(html).toContain("<dialog");
    expect(html).not.toContain("I accept the gift terms");
  });

  test("buying airtime from the pool asks for the price; paying is in the sheet", async () => {
    const { BuyAirtimeForm } = await import("../components/app/airtime/trade-forms");
    const networks = [{ network: "mtn", name: "MTN", currency: "NGN", open: true, sell_rate_bps: 8000, buy_rate_bps: 8800, min_amount: 10_000, max_amount: 500_000, available: 600_000 }];
    const html = renderToStaticMarkup(createElement(BuyAirtimeForm as never, { networks, initial: "mtn", phones: ["+2348051234567"], currency: "NGN", balance: 0 }));
    expect(html).toContain("See the price");
    expect(html).toContain("<dialog");
    expect(html).not.toContain("Pay ₦");
  });
});
