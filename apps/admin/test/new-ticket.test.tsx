// Support > New ticket: an admin finds the customer as they type (from WhatsApp or a call), gives the ticket a title and
// what they need, hands it to teams and an admin, and creates it; the tickets list searches every ticket and shows the
// teams.
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

const pushed: string[] = [];
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (path: string) => pushed.push(path), replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/support/new" }));

const { default: NewTicketPage } = await import("@/app/(console)/support/new/page");
const { default: TicketsPage } = await import("@/app/(console)/support/page");

const slow = { timeout: 30000 };
let sent: Array<{ method: string; path: string; search: string; body: unknown }>;

const customer = { object: "customer", kind: "customer", id: "c1", name: "Chidi Okafor", email: "chidi@example.com", phone: "+2348031234567", country: "NG", status: "active", store: { id: "s1", name: "bitocard.com", reseller_name: null } };
const ticket = {
  object: "support_ticket",
  id: "t1",
  reference: "T-000042",
  mode: "live",
  requester: "customer",
  queue: "bitocard",
  status: "open",
  category: "order",
  priority: "high",
  subject: "Card not received",
  source: "staff",
  store_id: "s1",
  customer_id: "c1",
  customer_reference: null,
  order_id: null,
  checkout_id: null,
  assignee_id: "a2",
  escalated_at: null,
  resolved_at: null,
  last_message_at: "2026-12-03T10:00:00Z",
  created_at: "2026-12-03T10:00:00Z",
  updated_at: "2026-12-03T10:00:00Z",
  reseller_id: "r1",
  teams: ["finance"],
  opened_by_id: "a1",
  github_issue: null,
  messages: [],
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
  sent = [];
  pushed.length = 0;
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const body = input.method === "GET" ? null : await input.json().catch(() => null);
    sent.push({ method: input.method, path: url.pathname, search: url.search, body });
    const ok = (value: unknown, status = 200) => Response.json(value, { status });
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Ngozi Eze", email: "ngozi@bitocard.com", roles: ["support"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname === "/v1/admin/support/tickets/requesters") return ok({ object: "list", data: url.searchParams.get("q")?.startsWith("chidi") ? [customer] : [] });
    if (url.pathname === "/v1/admin/support/tickets/assignees") return ok({ object: "list", data: [{ object: "admin", id: "a2", name: "Tolu Ade", email: "tolu@bitocard.com", roles: ["support"] }] });
    if (url.pathname === "/v1/admin/support/tickets" && input.method === "POST") return ok(ticket, 201);
    if (url.pathname === "/v1/admin/support/tickets") return ok({ object: "list", data: [ticket], has_more: false });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const render_ = (page: React.ReactNode) =>
  render(
    <AdminProviders>
      <AdminGate>{page}</AdminGate>
    </AdminProviders>,
  );

describe("opening a ticket for someone", () => {
  test(
    "finds the customer as the admin types, then creates the ticket handed to a team and an admin",
    slow,
    async () => {
      render_(<NewTicketPage />);
      const create = await screen.findByRole("button", { name: "Create ticket" });
      fireEvent.click(create);
      expect(await screen.findByText("Choose the customer.")).toBeTruthy();
      expect(sent.some(call => call.method === "POST")).toBe(false);

      fireEvent.change(screen.getByPlaceholderText("Email, name or phone"), { target: { value: "chidi@ex" } });
      const option = within(await screen.findByRole("listbox", { name: "Matching customers" })).getByRole("option");
      expect(within(option).getByText("Chidi Okafor")).toBeTruthy();
      expect(sent.find(call => call.path.endsWith("/requesters"))?.search).toContain("kind=customer");
      fireEvent.click(within(option).getByRole("button"));
      expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();

      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Card not received" } });
      fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "high" } });
      const editor = screen.getByRole("textbox", { name: "What they need" });
      editor.innerHTML = "<p>Paid an hour ago, no code yet.</p>";
      fireEvent.input(editor);
      fireEvent.click(screen.getByRole("checkbox", { name: "Finance" }));
      await waitFor(() => expect(screen.getByRole("option", { name: "Tolu Ade (tolu@bitocard.com)" })).toBeTruthy());
      fireEvent.change(screen.getByLabelText("Assign to"), { target: { value: "a2" } });
      fireEvent.click(screen.getByRole("checkbox", { name: "Tolu Ade" }));
      expect(screen.getByRole("button", { name: "Untag Tolu Ade" })).toBeTruthy();

      fireEvent.click(create);
      await waitFor(() => expect(pushed).toContain("/support/t1"));
      const post = sent.find(call => call.method === "POST" && call.path === "/v1/admin/support/tickets");
      expect(post?.body).toMatchObject({ requester: "customer", customer_id: "c1", subject: "Card not received", category: "other", priority: "high", message: "Paid an hour ago, no code yet.", teams: ["finance"], assignee_id: "a2", tagged_ids: ["a2"] });
    },
  );

  test(
    "a reseller is chosen the same way, and changing who it is for clears the choice",
    slow,
    async () => {
      render_(<NewTicketPage />);
      fireEvent.change(await screen.findByPlaceholderText("Email, name or phone"), { target: { value: "chidi" } });
      fireEvent.click(within(await screen.findByRole("listbox", { name: "Matching customers" })).getByRole("button"));
      fireEvent.click(screen.getByRole("radio", { name: "Reseller" }));
      expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
      expect(screen.getByPlaceholderText("Business, owner’s name or email")).toBeTruthy();
    },
  );
});

describe("the tickets list", () => {
  test(
    "has New ticket at the top right, shows teams, and a search looks through every ticket",
    slow,
    async () => {
      render_(<TicketsPage />);
      expect(await screen.findByText("Finance")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
      expect(pushed).toContain("/support/new");
      fireEvent.click(screen.getByRole("tab", { name: "Assigned to me" }));
      await waitFor(() => expect(sent.some(call => call.path === "/v1/admin/support/tickets" && call.search.includes("assigned=me"))).toBe(true));
      fireEvent.change(screen.getByRole("searchbox", { name: "Search support tickets" }), { target: { value: "T-000042" } });
      await waitFor(() => expect(sent.some(call => call.path === "/v1/admin/support/tickets" && call.search.includes("q=T-000042") && !call.search.includes("status="))).toBe(true));
      expect(await screen.findByText("Searching every ticket, open or resolved.")).toBeTruthy();
    },
  );
});
