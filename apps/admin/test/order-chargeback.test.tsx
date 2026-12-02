// Recording a chargeback from an order's page: the payments behind the order are listed to choose from (the only one
// chosen by itself), the amount is held to what was paid, and the chosen payment's ID is what is sent.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";
import type { AdminOrderDetail } from "@bitocard/api-client/admin";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/orders/o1" }));

const { OrderChargeback } = await import("@/components/order-chargeback");

type Payment = AdminOrderDetail["chargeable_payments"][number];
const slow = { timeout: 10000 };
let posts: Array<{ path: string; body: Record<string, unknown> }>;

const payment = (overrides: Partial<Payment> = {}): Payment => ({
  id: "11111111-1111-4111-8111-111111111111",
  reference: "bc_pay_one",
  purpose: "customer_top_up",
  gateway: "flutterwave",
  amount: 1_500_000,
  currency: "NGN",
  paid_at: "2026-12-01T10:00:00.000Z",
  disputed: false,
  ...overrides,
});

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  posts = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    if (input.method === "POST") posts.push({ path: url.pathname, body: await input.json() });
    return new Response(JSON.stringify({ object: "chargeback", id: "c1" }), { status: 200, headers: { "content-type": "application/json" } });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (payments: Payment[], onClose = () => undefined) =>
  render(
    <AdminProviders>
      <OrderChargeback open payments={payments} onClose={onClose} />
    </AdminProviders>,
  );

describe("recording a chargeback from an order", () => {
  test("the order's one payment is chosen; the dispute ID, an amount within it and a reason are sent", slow, async () => {
    const onClose = vi.fn();
    show([payment()], onClose);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("radio")).toHaveProperty("checked", true);
    const submit = within(dialog).getByRole("button", { name: "Record chargeback" });
    fireEvent.change(within(dialog).getByLabelText("Gateway dispute ID"), { target: { value: "FLW-DSP-9" } });
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "Cardholder says not theirs" } });
    fireEvent.change(within(dialog).getByLabelText("Disputed amount"), { target: { value: "20000" } });
    expect(within(dialog).getByText("More than was paid.")).toBeTruthy();
    expect(submit).toHaveProperty("disabled", true);
    fireEvent.change(within(dialog).getByLabelText("Disputed amount"), { target: { value: "5000" } });
    fireEvent.click(submit);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ path: "/v1/admin/chargebacks", body: { payment_id: payment().id, provider_dispute_id: "FLW-DSP-9", reason: "Cardholder says not theirs", amount: 500_000 } });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  test("several top-ups: one must be chosen; disputed ones are left out; none left says why", slow, async () => {
    const second = payment({ id: "22222222-2222-4222-8222-222222222222", reference: "bc_pay_two", gateway: "paystack" });
    const { unmount } = show([payment(), second, payment({ id: "33333333-3333-4333-8333-333333333333", disputed: true })]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("radio")).toHaveLength(2);
    fireEvent.change(within(dialog).getByLabelText("Gateway dispute ID"), { target: { value: "PSK-1" } });
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "Fraud reported" } });
    expect(within(dialog).getByRole("button", { name: "Record chargeback" })).toHaveProperty("disabled", true);
    fireEvent.click(within(dialog).getByText(/bc_pay_two/));
    fireEvent.click(within(dialog).getByRole("button", { name: "Record chargeback" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body.payment_id).toBe(second.id);
    unmount();

    show([payment({ disputed: true })]);
    expect(screen.getByText(/already has a chargeback recorded/)).toBeTruthy();
  });
});
