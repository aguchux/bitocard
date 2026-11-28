// Storefront > Promotions: finance and operations set BitoCard's own customers' welcome, top-up and referral bonuses
// (dollars typed, cents sent), confirmed before saving; support reads them.
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/storefront/promotions" }));

const { default: PromotionsPage } = await import("@/app/(console)/storefront/promotions/page");
const { toCents, topUpState } = await import("@/components/promotions");

const slow = { timeout: 10000 };
let roles: string[];
let puts: Array<Record<string, unknown>>;

const settings = {
  object: "promotion_settings",
  welcome: { enabled: false, web: 100, app: 200 },
  top_up: { enabled: false, percent: 0, max_usd: null, starts_at: null, ends_at: null, running: false },
  referral: { enabled: false, amount: 300, daily_limit: 10, total_limit: null },
  countries: [],
  updated_at: "2026-11-28T10:00:00.000Z",
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

beforeEach(() => {
  roles = ["finance"];
  puts = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Ngozi Eze", email: "ngozi@bitocard.com", roles, authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname === "/v1/admin/promotions" && input.method === "PUT") {
      puts.push(await input.json());
      return ok(settings);
    }
    if (url.pathname === "/v1/admin/promotions")
      return ok({
        object: "promotions_overview",
        settings,
        paid: { all_time: [{ kind: "referral", mode: "live", currency: "USD", count: 2, amount: 600 }], this_month: [] },
        referrals: { visits_web: 4, visits_app: 2, signups_web: 1, signups_app: 1, top: [{ customer_id: "c1", name: "Ada Obi", email: "ada@example.com", rewarded: 2 }] },
      });
    if (url.pathname === "/v1/admin/promotions/grants") return ok({ object: "list", has_more: false, data: [] });
    if (url.pathname === "/v1/admin/countries") return ok({ object: "list", data: [{ code: "NG", name: "Nigeria" }] });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const page = () =>
  render(
    <AdminProviders>
      <AdminGate>
        <PromotionsPage />
      </AdminGate>
    </AdminProviders>,
  );

describe("Promotions", () => {
  test("dollars typed are sent as cents, after confirming", async () => {
    page();
    const web = (await screen.findByLabelText("Signed up on the web (US$)", {}, slow)) as HTMLInputElement;
    expect(web.value).toBe("1.00");
    fireEvent.click(screen.getByRole("switch", { name: "Pay the welcome bonus" }));
    fireEvent.change(web, { target: { value: "2.5" } });
    fireEvent.change(screen.getByLabelText("Signed up in the app (US$)"), { target: { value: "5" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts).toEqual([{ welcome: { enabled: true, web: 250, app: 500 } }]));
    expect(screen.getByText("Ada Obi")).toBeTruthy();
  });

  test("support reads but cannot change", async () => {
    roles = ["support"];
    page();
    await screen.findByLabelText("Signed up on the web (US$)", {}, slow);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect((screen.getByLabelText("Signed up on the web (US$)") as HTMLInputElement).disabled).toBe(true);
  });

  test("helpers: cents and the top-up bonus's state", () => {
    expect([toCents("2.5"), toCents("10"), toCents("1.234"), toCents("abc")]).toEqual([250, 1000, null, null]);
    const base = { enabled: true, percent: 5, max_usd: null, starts_at: null, ends_at: null, running: false };
    expect(topUpState({ ...base, running: true }).label).toBe("Running");
    expect(topUpState({ ...base, starts_at: "2999-01-01T00:00:00Z" }).label).toBe("Scheduled");
    expect(topUpState({ ...base, ends_at: "2000-01-01T00:00:00Z" }).label).toBe("Ended");
    expect(topUpState({ ...base, enabled: false }).label).toBe("Off");
  });
});
