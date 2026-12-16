// The reseller page's Feature switches: a switch gated by market and reseller (virtual cards) is off for the reseller
// until switched on here, and says whether their market is on too; other switches follow their country.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/resellers/r1" }));

const { ResellerSwitchesCard } = await import("@/components/reseller-switches");

let rows: Array<{ object: "switch"; key: string; scope: string; country_code: string | null; reseller_id: string | null; enabled: boolean }>;
let puts: Array<Record<string, unknown>>;

beforeEach(() => {
  rows = [];
  puts = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    if (url.pathname === "/v1/admin/auth/session") return Response.json({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Ngozi Eze", email: "ngozi@bitocard.com", roles: ["operations"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (input.method === "PUT") {
      const body = await input.json();
      puts.push({ key: url.pathname.split("/").pop(), ...body });
      return Response.json({ object: "switch", ...body });
    }
    if (url.pathname === "/v1/admin/switches") {
      return Response.json({
        object: "list",
        data: rows,
        has_more: false,
        definitions: {
          customer_wallets: { scopes: ["global", "country", "reseller"], description: "Wallets.", default: true },
          reseller_virtual_cards: { scopes: ["country", "reseller"], description: "Cards.", default: false, gate: "market_and_reseller" },
        },
      });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = (features: Record<string, boolean>) =>
  render(
    <AdminProviders>
      <AdminGate>
        <ResellerSwitchesCard resellerId="r1" features={features} />
      </AdminGate>
    </AdminProviders>,
  );

describe("a reseller's feature switches", () => {
  test("cards stay off for the reseller until switched on on their page, even where the market is on", async () => {
    card({ customer_wallets: true, reseller_virtual_cards: false });
    expect(await screen.findByText("Off until switched on here (and for their market)")).toBeTruthy();
    const toggle = screen.getByRole("switch", { name: "Reseller virtual cards for this reseller" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Follows their country or the global setting")).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(puts).toEqual([{ key: "reseller_virtual_cards", reseller_id: "r1", enabled: true }]));
  });

  test("switched on here: says whether the market is on too", async () => {
    rows = [{ object: "switch", key: "reseller_virtual_cards", scope: "reseller", country_code: null, reseller_id: "r1", enabled: true }];
    const { unmount } = card({ reseller_virtual_cards: false });
    expect(await screen.findByText("Switched on here; waiting for their market to be switched on")).toBeTruthy();
    unmount();
    card({ reseller_virtual_cards: true });
    expect(await screen.findByText("On: switched on here and for their market")).toBeTruthy();
  });
});
