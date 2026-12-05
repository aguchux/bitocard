// Settings > Email domains: the popular throwaway domains first, toggling one blocked, blocking all shown, adding one,
// updating from the list; support reads without controls.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/settings/email-domains",
}));

const { default: EmailDomainsPage } = await import("@/app/(console)/settings/email-domains/page");

const slow = { timeout: 10000 };
let roles: string[];
let rows: Array<{ domain: string; source: "list" | "admin"; popular: boolean; blocked: boolean; note: string | null }>;
let spared = false;
let calls: Array<{ method: string; path: string; body: unknown }>;

const present = (row: (typeof rows)[number]) => ({ object: "email_domain", ...row, blocked_at: row.blocked ? "2026-12-05T08:00:00.000Z" : null, created_at: "2026-12-05T08:00:00.000Z", updated_at: "2026-12-05T08:00:00.000Z" });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  roles = ["operations"];
  spared = false;
  calls = [];
  rows = [
    { domain: "mailinator.com", source: "list", popular: true, blocked: false, note: null },
    { domain: "yopmail.com", source: "list", popular: true, blocked: true, note: "Throwaway" },
    { domain: "rare-temp.io", source: "list", popular: false, blocked: false, note: null },
  ];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown, status = 200) => Response.json(value, { status });
    const body = input.method === "GET" ? null : await input.clone().json().catch(() => null);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Obi Eze", email: "obi@bitocard.com", roles, authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname === "/v1/admin/email-domains/accounts") {
      const status = url.searchParams.get("status");
      const data = status === "waiting" ? [{ object: "email_domain_account", id: "c1", kind: "customer", subject_id: "s1", name: "Temp Tola", email: "tola@yopmail.com", store: "BitoCard", resellers: [], domain: "yopmail.com", status: spared ? "spared" : "waiting", found_at: "2026-12-05T08:00:00.000Z", close_after: "2026-12-06T08:00:00.000Z", warned_at: "2026-12-05T08:00:00.000Z", closed_at: null, cleared_reason: null, kept_reasons: [] }] : [];
      return ok({ object: "list", counts: { waiting: spared ? 0 : 1, kept: 0, closed: 0 }, data: spared ? [] : data });
    }
    if (url.pathname === "/v1/admin/email-domains/accounts/c1/spare") {
      spared = true;
      return ok({ object: "email_domain_account", id: "c1", status: "spared" }, 201);
    }
    if (url.pathname.startsWith("/v1/admin/email-domains")) calls.push({ method: input.method, path: url.pathname + url.search, body });
    if (url.pathname === "/v1/admin/email-domains" && input.method === "GET") {
      const p = url.searchParams;
      const data = rows
        .filter(row => (p.get("popular") === "true" ? row.popular : true))
        .filter(row => (p.get("status") ? row.blocked === (p.get("status") === "blocked") : true))
        .filter(row => (p.get("source") ? row.source === p.get("source") : true))
        .filter(row => (p.get("q") ? row.domain.includes(p.get("q") as string) : true));
      const blocked = rows.filter(row => row.blocked).length;
      return ok({ object: "list", data: data.map(present), matched: data.length, has_more: false, counts: { total: rows.length, blocked, allowed: rows.length - blocked, popular: rows.filter(row => row.popular).length, admin: rows.filter(row => row.source === "admin").length } });
    }
    if (url.pathname === "/v1/admin/email-domains" && input.method === "POST") {
      const added = { domain: (body as { domain: string }).domain, source: "admin" as const, popular: false, blocked: true, note: null };
      rows.push(added);
      return ok(present(added), 201);
    }
    if (url.pathname === "/v1/admin/email-domains/bulk") {
      const changed = rows.filter(row => row.popular && row.blocked !== (body as { blocked: boolean }).blocked);
      for (const row of changed) row.blocked = (body as { blocked: boolean }).blocked;
      return ok({ object: "email_domain_bulk", blocked: (body as { blocked: boolean }).blocked, changed: changed.length }, 201);
    }
    if (url.pathname === "/v1/admin/email-domains/refresh") return ok({ object: "email_domain_refresh", listed: 10600, added: 76 }, 201);
    const match = url.pathname.match(/^\/v1\/admin\/email-domains\/(.+)$/);
    if (match && input.method === "PATCH") {
      const row = rows.find(item => item.domain === decodeURIComponent(match[1]))!;
      row.blocked = (body as { blocked: boolean }).blocked;
      return ok(present(row));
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
        <EmailDomainsPage />
      </AdminGate>
    </AdminProviders>,
  );

describe("email domains", () => {
  test("shows the popular domains, toggles one blocked and blocks all shown", slow, async () => {
    renderPage();
    expect((await screen.findAllByText("mailinator.com")).length).toBeGreaterThan(0);
    expect(screen.queryByText("rare-temp.io")).toBeNull();
    expect(calls[0].path).toContain("popular=true");

    fireEvent.click(screen.getAllByRole("switch", { name: "Block mailinator.com" })[0]);
    await waitFor(() => expect(calls.some(call => call.method === "PATCH" && call.path.endsWith("/mailinator.com"))).toBe(true));
    expect(calls.find(call => call.method === "PATCH")?.body).toEqual({ blocked: true });
    await waitFor(() => expect(screen.getAllByRole("switch", { name: "Block mailinator.com" })[0].getAttribute("aria-checked")).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "Allow all 2" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Allow them" }));
    await waitFor(() => expect(calls.find(call => call.path.endsWith("/bulk"))?.body).toEqual({ blocked: false, popular: true }));
    expect(await screen.findByText("2 domains allowed.")).toBeTruthy();
  });

  test("adds a domain blocked, and updates the library from the list", slow, async () => {
    renderPage();
    await screen.findAllByText("mailinator.com");
    fireEvent.click(screen.getByRole("button", { name: "Block a domain" }));
    fireEvent.change(await screen.findByLabelText("Domain"), { target: { value: "tempinbox.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Block domain" }));
    await waitFor(() => expect(calls.find(call => call.method === "POST" && call.path === "/v1/admin/email-domains")?.body).toEqual({ domain: "tempinbox.example", blocked: true }));

    fireEvent.click(screen.getByRole("button", { name: "Update from the list" }));
    expect(await screen.findByText("76 new domains added from the list, allowed.")).toBeTruthy();
  });

  test("lists accounts waiting to be deleted and spares one", slow, async () => {
    renderPage();
    expect((await screen.findAllByText("Temp Tola")).length).toBeGreaterThan(0);
    expect(await screen.findByRole("tab", { name: /Waiting \(1\)/ })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Spare" })[0]);
    await waitFor(() => expect(spared).toBe(true));
    await waitFor(() => expect(screen.queryAllByText("Temp Tola")).toHaveLength(0));
  });

  test("support reads without controls", slow, async () => {
    roles = ["support"];
    renderPage();
    await screen.findAllByText("mailinator.com");
    expect((screen.getAllByRole("switch", { name: "Block mailinator.com" })[0] as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Block a domain" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Block all/ })).toBeNull();
    expect((await screen.findAllByText("Temp Tola")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Spare" })).toBeNull();
  });
});
