// Spin and win is split in two: Settings > Spin and win holds the switches and each market's wheel, and Storefront >
// Spin and win only the figures and lists, pointing to the settings.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/settings/spin-and-win" }));

const { default: SettingsPage } = await import("@/app/(console)/settings/spin-and-win/page");
const { default: SpinsPage } = await import("@/app/(console)/storefront/spins/page");
const slow = { timeout: 15000 };

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Obi Eze", email: "obi@bitocard.com", roles: ["operations"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname === "/v1/admin/countries") return ok({ object: "list", data: [{ object: "country", code: "NG", name: "Nigeria", currency: "NGN", spin_daily_limit: 2, public_spin_limit: 6, public_spins_enabled: true, spin_slots: null, spin_total_minor: null }] });
    if (url.pathname === "/v1/admin/switches") return ok({ object: "list", data: [], definitions: { spin_rewards: { description: "Spin and win", scopes: ["global", "country", "reseller"], default: false } } });
    if (url.pathname === "/v1/admin/spins") return ok({ object: "list", data: [], has_more: false, totals: { spins: 0, won: [], usd: "0" }, customers: 0, exchanged: [] });
    if (url.pathname === "/v1/admin/spins/allowances") return ok({ object: "list", data: [], has_more: false });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Spin and win settings apart from its lists", () => {
  test("Settings > Spin and win has the switches and each market's wheel", slow, async () => {
    render(<AdminProviders><AdminGate><SettingsPage /></AdminGate></AdminProviders>);
    expect(await screen.findByText("Nigeria")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Spin and win globally" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Promotion in Nigeria" })).toBeTruthy();
  });

  test("Storefront > Spin and win shows the figures and links to the settings", slow, async () => {
    render(<AdminProviders><AdminGate><SpinsPage /></AdminGate></AdminProviders>);
    expect(await screen.findByText("Latest spins")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings > Spin and win" }).getAttribute("href")).toBe("/settings/spin-and-win");
    expect(screen.queryByRole("switch", { name: "Spin and win globally" })).toBeNull();
  });
});
