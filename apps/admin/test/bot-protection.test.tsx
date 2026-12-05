// Settings > Bot protection: what the human check saw, switching it per form and the app's exemption, following an address.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/settings/bot-protection",
}));

const { default: BotProtectionPage } = await import("@/app/(console)/settings/bot-protection/page");

const slow = { timeout: 15000 };
let roles: string[];
let calls: Array<{ method: string; path: string; body: unknown }>;
let settings: Record<string, unknown>;

beforeEach(() => {
  roles = ["operations"];
  calls = [];
  settings = { object: "human_check_settings", customer_signin: true, customer_signup: true, reseller_signin: true, reseller_signup: true, app_exempt: true, updated_at: "2026-12-05T08:00:00.000Z" };
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    const body = input.method === "GET" ? null : await input.clone().json().catch(() => null);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Obi Eze", email: "obi@bitocard.com", roles, authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname.startsWith("/v1/admin/human-check")) calls.push({ method: input.method, path: url.pathname + url.search, body });
    if (url.pathname === "/v1/admin/human-check/settings") {
      settings = { ...settings, ...(body as object) };
      return ok(settings);
    }
    if (url.pathname === "/v1/admin/human-check/report") {
      return ok({
        object: "human_check_report",
        hours: Number(url.searchParams.get("hours")),
        settings,
        counts: { issued: 40, passed: 30, failed: 6, locked: 2, used: 28, missing: 12, invalid: 1, app_exempt: 5, pass_rate: 78.9 },
        surfaces: [{ surface: "customer_signin", issued: 20, passed: 15, failed: 3, refused: 9, used: 14 }],
        suspicious_addresses: [{ ip: "102.89.1.7", events: 11 }],
        events: [{ id: "e1", kind: "missing", surface: "customer_signin", ip: "102.89.1.7", user_agent: "python-requests/2.31", email: "bot@example.com", detail: null, created_at: "2026-12-05T09:00:00.000Z" }],
      });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderPage = () =>
  render(
    <AdminProviders>
      <AdminGate>
        <BotProtectionPage />
      </AdminGate>
    </AdminProviders>,
  );

describe("bot protection", () => {
  test("shows what the check saw, switches it per form and follows an address", slow, async () => {
    renderPage();
    expect(await screen.findByText("78.9% of tries")).toBeTruthy();
    expect(screen.getAllByText("bot@example.com").length).toBeGreaterThan(0);
    expect(screen.getAllByText("python-requests/2.31").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("switch", { name: "Let BitoCard's mobile app through" }));
    await waitFor(() => expect(calls.find(call => call.method === "PUT")?.body).toEqual({ app_exempt: false }));
    fireEvent.click(screen.getByRole("switch", { name: "Seller HQ sign-in (bitocard.com and stores)".replace(" (bitocard.com and stores)", "") }));
    await waitFor(() => expect(calls.filter(call => call.method === "PUT").at(-1)?.body).toEqual({ reseller_signin: false }));

    fireEvent.click(screen.getAllByRole("button", { name: "102.89.1.7" })[0]!);
    await waitFor(() => expect(calls.filter(call => call.method === "GET").at(-1)?.path).toContain("ip=102.89.1.7"));
  });

  test("support reads without switching", slow, async () => {
    roles = ["support"];
    renderPage();
    await screen.findByText("78.9% of tries");
    expect((screen.getByRole("switch", { name: "Customer sign-up" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
