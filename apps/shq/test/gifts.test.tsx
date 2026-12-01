// Gifts in SHQ: the reseller's own gifts (made through the API) with their link and Cancel while open, and their store
// customers' gifts without a link or who claimed them.
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/gifts" }));
vi.mock("@/components/shq-shell", () => ({ ShqShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
const role = { value: "owner" };
vi.mock("@/components/reseller", () => ({
  useReseller: () => ({ membership: { role: role.value }, mode: "live" }),
  can: (membership: { role: string }, ...roles: string[]) => membership.role === "owner" || roles.includes(membership.role),
}));

const { default: GiftsPage } = await import("@/app/(console)/gifts/page");

const gift = (extra: Record<string, unknown> = {}) => ({
  object: "gift",
  id: "g1",
  number: "G-000123",
  mode: "live",
  source: "api",
  kind: "airtime",
  visibility: "public",
  status: "open",
  store_id: "s1",
  customer_reference: "cust_8842",
  sender_name: "Chidi O.",
  country: "NG",
  network: "mtn",
  product_id: "p1",
  product_name: "MTN Nigeria airtime",
  face_value: 200_000,
  face_currency: "NGN",
  locked: 196_000,
  currency: "NGN",
  message: null,
  expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  claimed_at: null,
  claimed_by: null,
  order_id: null,
  claim_failures: 0,
  failure_reason: null,
  url: "https://acme.bitocard.com/g/bcg_Xk3pQ9vL2mN7rT4wY8zA1b",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  ...extra,
});

let calls: string[];
beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  role.value = "owner";
  calls = [];
  globalThis.fetch = (async (input: Request) => {
    const url = new URL(input.url);
    calls.push(`${input.method} ${url.pathname}${url.search}`);
    if (input.method === "POST" && url.pathname === "/v1/gifts/g1/cancel") return Response.json(gift({ status: "cancelled" }));
    if (url.pathname === "/v1/gifts") {
      return Response.json({
        object: "list",
        has_more: false,
        data: [gift(), gift({ id: "g2", number: "G-000124", source: "store", customer_reference: null, status: "claimed", url: null, claimed_at: new Date().toISOString(), sender_name: "Ngozi A." })],
      });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found.", request_id: "req_1" } }, { status: 404 });
  }) as typeof fetch;
});

afterEach(cleanup);

const page = () =>
  render(
    <AdminProviders>
      <GiftsPage />
    </AdminProviders>,
  );

describe("gifts in SHQ", () => {
  it("lists their own gifts with the link and Cancel, and store customers’ gifts without", async () => {
    page();
    expect((await screen.findAllByText("₦2,000.00 MTN airtime")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Your system (cust_8842)").length).toBeGreaterThan(0);
    expect(screen.getAllByText("A store customer").length).toBeGreaterThan(0);
    // The table is drawn for phones and desktops: one Copy link per drawing, only for their own open gift.
    expect(screen.getAllByRole("button", { name: "Copy link" }).length).toBeLessThanOrEqual(2);
    expect(screen.getAllByRole("button", { name: "Cancel" }).length).toBeLessThanOrEqual(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]!);
    // The confirmation is a native <dialog> (hidden from jsdom's accessibility tree).
    fireEvent.click(await screen.findByRole("button", { name: "Cancel gift", hidden: true }));
    await vi.waitFor(() => expect(calls).toContain("POST /v1/gifts/g1/cancel"));
  });

  it("filters to their own gifts", async () => {
    page();
    await screen.findAllByText("₦2,000.00 MTN airtime");
    fireEvent.click(screen.getAllByRole("tab", { name: "Yours" })[0]!);
    await vi.waitFor(() => expect(calls.some(call => call.includes("source=api"))).toBe(true));
  });

  it("members without access are told so", () => {
    role.value = "marketing";
    page();
    expect(screen.getByText("No access")).toBeTruthy();
  });
});
