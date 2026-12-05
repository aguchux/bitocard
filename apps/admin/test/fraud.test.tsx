// Settings > Fraud controls: the limits and the spin rule, numbers refused with every account involved, blocking one.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/settings/fraud",
}));

const { default: FraudPage } = await import("@/app/(console)/settings/fraud/page");

const slow = { timeout: 15000 };
let roles: string[];
let calls: Array<{ method: string; path: string; body: unknown }>;
let settings: Record<string, unknown>;

const person = (id: string, name: string) => ({ id, name, email: `${id}@example.com`, status: "active", store: "bitocard.com", joined_at: "2026-12-01T08:00:00.000Z" });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  roles = ["operations"];
  calls = [];
  settings = { object: "fraud_settings", recipient_guard: true, recipient_max_accounts: 2, recipient_window_days: 30, spin_requires_phone: true, updated_at: "2026-12-05T08:00:00.000Z" };
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown, status = 200) => Response.json(value, { status });
    const body = input.method === "GET" ? null : await input.clone().json().catch(() => null);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Obi Eze", email: "obi@bitocard.com", roles, authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname.startsWith("/v1/admin/fraud")) calls.push({ method: input.method, path: url.pathname + url.search, body });
    if (url.pathname === "/v1/admin/fraud/settings" && input.method === "GET") return ok(settings);
    if (url.pathname === "/v1/admin/fraud/settings" && input.method === "PUT") {
      settings = { ...settings, ...(body as object) };
      return ok(settings);
    }
    if (url.pathname === "/v1/admin/fraud/numbers") {
      return ok({
        object: "list",
        settings,
        data: [
          {
            object: "recipient_number",
            phone: "+2348031110001",
            blocked: null,
            accounts_in_window: 2,
            accounts: [{ ...person("c1", "Ada One"), uses: 3, first_at: "2026-12-01T08:00:00.000Z", last_at: "2026-12-04T08:00:00.000Z" }, { ...person("c2", "Ada Two"), uses: 1, first_at: "2026-12-02T08:00:00.000Z", last_at: "2026-12-04T09:00:00.000Z" }],
            refused: [{ ...person("c3", "Ada Three"), reason: "too_many_accounts", attempts: 4, last_at: "2026-12-05T07:00:00.000Z" }],
            last_refused_at: "2026-12-05T07:00:00.000Z",
          },
        ],
      });
    }
    if (url.pathname === "/v1/admin/fraud/blocked-numbers") return ok({ phone: "+2348031110001", reason: "Farming" }, 201);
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
        <FraudPage />
      </AdminGate>
    </AdminProviders>,
  );

describe("fraud controls", () => {
  test("changes the limit, shows a refused number's accounts and blocks it", slow, async () => {
    renderPage();
    expect(await screen.findByText("+2348031110001")).toBeTruthy();
    expect(screen.getByText("Ada Three").getAttribute("href")).toBe("/storefront/customers/c3");
    expect(screen.getByText("2 accounts in the window")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Accounts allowed per number"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find(call => call.method === "PUT")?.body).toEqual({ recipient_max_accounts: 3, recipient_window_days: 30 }));

    fireEvent.click(screen.getByRole("switch", { name: "Spin and win needs a confirmed mobile number" }));
    await waitFor(() => expect(calls.filter(call => call.method === "PUT").at(-1)?.body).toEqual({ spin_requires_phone: false }));

    fireEvent.click(screen.getByRole("button", { name: "Block number" }));
    const dialog = await screen.findByRole("dialog", { name: /Block \+2348031110001/ });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Many accounts, one person" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Block number" }));
    await waitFor(() => expect(calls.find(call => call.path === "/v1/admin/fraud/blocked-numbers")?.body).toEqual({ phone: "+2348031110001", reason: "Many accounts, one person" }));
  });

  test("support reads and blocks but does not change the controls", slow, async () => {
    roles = ["support"];
    renderPage();
    await screen.findByText("+2348031110001");
    expect((screen.getByRole("switch", { name: "One number, many accounts" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByRole("button", { name: "Block number" })).toBeTruthy();
  });
});
