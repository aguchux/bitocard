// Helen > Suspicious accounts and Helen > Settings: each account with the rules' signals and Helen's own reading;
// Helen blocks them herself and operations unblock each one or mark it for deletion (support only reads); her watch's settings.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/helen/suspects",
}));

const { default: SuspectsPage } = await import("@/app/(console)/helen/suspects/page");
const { default: SettingsPage } = await import("@/app/(console)/helen/settings/page");
const { default: ReservePage } = await import("@/app/(console)/helen/reserve/page");

const slow = { timeout: 15000 };
let roles: string[];
let calls: Array<{ method: string; path: string; body: unknown }>;
let watch: Record<string, unknown>;

const suspect = (status: string, action: string | null = null) => ({
  object: "helen_suspect",
  id: "s1",
  kind: "customer",
  subject_id: "c1",
  score: 5,
  signals: [
    { code: "crowded_number", label: "Tops up numbers that 3 or more accounts top up", count: 1, points: 3 },
    { code: "irregular_name", label: "Irregular name (repeated characters, keyboard runs, digits or symbols)", count: 1, points: 2 },
  ],
  ai: { score: 91, verdict: "fraud", reason: "A keyboard-mash name topping up a number four accounts share.", reviewed_at: "2026-12-05T09:00:00.000Z" },
  status,
  action,
  note: null,
  first_seen_at: "2026-12-05T08:00:00.000Z",
  last_seen_at: "2026-12-05T09:00:00.000Z",
  decided_at: null,
  fraud: null as string | null,
  withheld: [] as Array<Record<string, unknown>>,
  account: { name: "Qwerty Xxxx", email: "qwerty@example.com", status: action ? "suspended" : "active", country: "NG", joined_at: "2026-12-01T08:00:00.000Z", store: { name: "BitoCard", house: true }, reseller: null, link: "/storefront/customers/c1", deletes_at: null, deletion_kept: null },
});

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  roles = ["operations"];
  calls = [];
  watch = { object: "helen_watch_settings", watch_enabled: true, min_score: 5, ai_review: true, ai_min_score: 70, fraud_sweep: true, ai_available: true, updated_at: "2026-12-05T08:00:00.000Z" };
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    const body = input.method === "GET" ? null : await input.clone().json().catch(() => null);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Obi Eze", email: "obi@bitocard.com", roles, authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname.startsWith("/v1/admin/helen")) calls.push({ method: input.method, path: url.pathname + url.search, body });
    if (url.pathname === "/v1/admin/helen/suspects") {
      const status = url.searchParams.get("status") ?? "open";
      const deleting = { ...suspect("actioned", "deletion"), fraud: "Helen’s verdict: fraud", withheld: [{ id: "f1", mode: "live", currency: "NGN", amount: 500000, returned: false, created_at: "2026-12-05T09:00:00.000Z" }] };
      return ok({ object: "list", counts: { watching: 4, open: 1, dismissed: 0, actioned: 1 }, data: status === "open" ? [suspect("open", "blocked")] : status === "actioned" ? [deleting] : [] });
    }
    if (url.pathname === "/v1/admin/helen/reserve") {
      return ok({
        object: "fraud_reserve",
        mode: "live",
        balances: [{ currency: "NGN", balance: 500000 }],
        data: [{ object: "fraud_reserve_credit", id: "f1", suspect_id: "s1", kind: "customer", subject_id: "c1", mode: "live", currency: "NGN", amount: 500000, sources: [{ kind: "customer_wallet", amount: 500000 }], email: "qwerty@example.com", account_name: "Qwerty Xxxx", reason: "Helen’s verdict: fraud", reference: "fraud_reserve:f1", created_at: "2026-12-05T09:00:00.000Z", returned_at: null, return_reason: null, link: "/storefront/customers/c1" }],
      });
    }
    if (url.pathname === "/v1/admin/helen/reserve/f1") return ok({ object: "fraud_reserve_credit", id: "f1", metadata: { kind: "customer", customer: { email: "qwerty@example.com", name: "Qwerty Xxxx" } } });
    if (url.pathname === "/v1/admin/helen/suspects/s1/delete") return ok(suspect("actioned", "deletion"));
    if (url.pathname === "/v1/admin/helen/suspects/s1/unblock") return ok(suspect("dismissed"));
    if (url.pathname === "/v1/admin/helen/watch/settings") {
      if (input.method === "PUT") watch = { ...watch, ...(body as object) };
      return ok(watch);
    }
    if (url.pathname === "/v1/admin/helen") return ok({ object: "helen_settings", enabled: true, reason: null, model: "anthropic:claude-sonnet-5-5", embedding_model: "openai:text-embedding-3-small" });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (page: React.ReactNode) =>
  render(
    <AdminProviders>
      <AdminGate>{page}</AdminGate>
    </AdminProviders>,
  );

describe("Helen > Suspicious accounts", () => {
  test("shows the accounts Helen blocked with her reading; operations mark one for deletion or unblock it", slow, async () => {
    show(<SuspectsPage />);
    expect(await screen.findByText("Qwerty Xxxx")).toBeTruthy();
    expect(screen.getByText("Helen 91/100 · Likely fraud")).toBeTruthy();
    expect(screen.getByText("A keyboard-mash name topping up a number four accounts share.")).toBeTruthy();
    expect(screen.getByText(/Tops up numbers that 3 or more accounts top up/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open account" }).getAttribute("href")).toBe("/storefront/customers/c1");
    expect(screen.getByRole("link", { name: "Ask Helen about this" }).getAttribute("href")).toContain("/helen?ask=");

    expect(screen.getByText("Blocked by Helen")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Mark for deletion" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Confirmed farming with many accounts" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark for deletion" }));
    await waitFor(() => expect(calls.find(call => call.method === "POST")).toEqual({ method: "POST", path: "/v1/admin/helen/suspects/s1/delete", body: { reason: "Confirmed farming with many accounts" } }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Unblock" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "A family phone, checked" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Unblock" }));
    await waitFor(() => expect(calls.filter(call => call.method === "POST").at(-1)).toEqual({ method: "POST", path: "/v1/admin/helen/suspects/s1/unblock", body: { reason: "A family phone, checked" } }));
  });

  test("a fraud account shows the money moved to the fraud reserve", slow, async () => {
    show(<SuspectsPage />);
    await screen.findByText("Qwerty Xxxx");
    fireEvent.click(screen.getByRole("tab", { name: /Deleting/ }));
    expect(await screen.findByText(/Moved to the fraud reserve: .*5,000/)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Fraud reserve" }).every(link => link.getAttribute("href") === "/helen/reserve")).toBe(true);
  });

  test("support reads without acting", slow, async () => {
    roles = ["support"];
    show(<SuspectsPage />);
    await screen.findByText("Qwerty Xxxx");
    expect(screen.queryByRole("button", { name: "Unblock" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark for deletion" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Run the watch now" })).toBeNull();
  });
});

describe("Helen > Settings", () => {
  test("operations change the watch; her model is shown", slow, async () => {
    show(<SettingsPage />);
    const toggle = await screen.findByRole("switch", { name: "Helen reads accounts herself" });
    expect(await screen.findByText("anthropic:claude-sonnet-5-5")).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(calls.find(call => call.method === "PUT")?.body).toEqual({ ai_review: false }));
    fireEvent.change(screen.getByRole("combobox", { name: "Helen’s score to block an account" }), { target: { value: "80" } });
    await waitFor(() => expect(calls.filter(call => call.method === "PUT").at(-1)?.body).toEqual({ ai_min_score: 80 }));
  });
});

describe("Helen > Fraud reserve", () => {
  test("operations and finance see the balances and the credit log with each account's details", slow, async () => {
    roles = ["finance"];
    show(<ReservePage />);
    expect(await screen.findByText("Held in NGN")).toBeTruthy();
    expect((await screen.findAllByText("qwerty@example.com · Customer")).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Qwerty Xxxx" })[0].getAttribute("href")).toBe("/storefront/customers/c1");
    fireEvent.click(screen.getAllByRole("button", { name: "Details" })[0]);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByText(/"email": "qwerty@example.com"/)).toBeTruthy());
  });

  test("support is told it cannot see the log, and nothing is fetched", slow, async () => {
    roles = ["support"];
    show(<ReservePage />);
    expect(await screen.findByText(/Only operations and finance can see the fraud reserve/)).toBeTruthy();
    expect(calls.some(call => call.path.startsWith("/v1/admin/helen/reserve"))).toBe(false);
  });
});

describe("Helen > Settings: the fraud reserve switch", () => {
  test("operations turn taking fraud accounts' money off", slow, async () => {
    show(<SettingsPage />);
    fireEvent.click(await screen.findByRole("switch", { name: "Take fraud accounts’ money into the reserve" }));
    await waitFor(() => expect(calls.find(call => call.method === "PUT")?.body).toEqual({ fraud_sweep: false }));
  });
});
