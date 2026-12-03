// SHQ Support > New ticket: a store opens a ticket for one of its customers who called or wrote on WhatsApp (found as
// they type), assigns it and tags team members; its own questions to BitoCard are not handed to the team. Every team role
// handles tickets.
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

const pushed: string[] = [];
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (path: string) => pushed.push(path), replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/support/new" }));
vi.mock("@/components/shq-shell", () => ({ ShqShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
const role = { value: "developer" };
vi.mock("@/components/reseller", () => ({
  useReseller: () => ({ membership: { role: role.value }, mode: "live", user: { id: "u1" } }),
  can: (membership: { role: string }, ...roles: string[]) => membership.role === "owner" || roles.includes(membership.role),
}));

const { default: NewTicketPage } = await import("@/app/(console)/support/new/page");

const slow = { timeout: 30000 };
let sent: Array<{ method: string; path: string; search: string; body: unknown }>;
const customer = { object: "customer", kind: "customer", id: "c1", name: "Chidi Okafor", email: "chidi@example.com", phone: "+2348031234567", country: "NG", status: "active", store: { id: "s1", name: "Ada Digital", reseller_name: null } };

beforeEach(() => {
  sent = [];
  pushed.length = 0;
  role.value = "developer";
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  globalThis.fetch = (async (input: Request) => {
    const url = new URL(input.url);
    const body = input.method === "GET" ? null : await input.json().catch(() => null);
    sent.push({ method: input.method, path: url.pathname, search: url.search, body });
    if (url.pathname === "/v1/support/tickets/requesters") return Response.json({ object: "list", data: url.searchParams.get("q")?.startsWith("chidi") ? [customer] : [] });
    if (url.pathname === "/v1/support/tickets/assignees")
      return Response.json({ object: "list", data: [{ object: "team_member", id: "u1", name: "Dayo Ade", email: "dayo@ada.ng", roles: ["developer"] }, { object: "team_member", id: "u2", name: "Tolu Ade", email: "tolu@ada.ng", roles: ["support"] }] });
    if (url.pathname === "/v1/support/tickets" && input.method === "POST") return Response.json({ object: "support_ticket", id: "t9", reference: "T-000009", messages: [] }, { status: 201 });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found.", request_id: "req_1" } }, { status: 404 });
  }) as typeof fetch;
});

afterEach(cleanup);

const page = () =>
  render(
    <AdminProviders>
      <NewTicketPage />
    </AdminProviders>,
  );

describe("opening a ticket in SHQ", () => {
  it(
    "finds the store's customer, assigns and tags team members, and opens it for them",
    slow,
    async () => {
      page();
      const create = await screen.findByRole("button", { name: "Create ticket" });
      fireEvent.click(create);
      expect(await screen.findByText("Choose the customer.")).toBeTruthy();

      fireEvent.change(screen.getByPlaceholderText("Email, name or phone"), { target: { value: "chidi@" } });
      const matches = await screen.findByRole("listbox", { name: "Matching customers" });
      fireEvent.click(within(matches).getByRole("button"));
      expect(screen.getByText("Chidi Okafor")).toBeTruthy();

      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Called about a missing code" } });
      fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "urgent" } });
      const editor = screen.getByRole("textbox", { name: "What they need" });
      editor.innerHTML = "<p>They rang: the code did not arrive.</p>";
      fireEvent.input(editor);
      await waitFor(() => expect(screen.getByRole("checkbox", { name: "Tolu Ade" })).toBeTruthy());
      fireEvent.change(screen.getByLabelText("Assign to"), { target: { value: "u2" } });
      fireEvent.click(screen.getByRole("checkbox", { name: "Tolu Ade" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Dayo Ade" }));
      expect(screen.getByText("(you)")).toBeTruthy();

      fireEvent.click(create);
      await waitFor(() => expect(pushed).toContain("/support/t9"));
      const post = sent.find(call => call.method === "POST" && call.path === "/v1/support/tickets");
      expect(post?.body).toMatchObject({ requester: "customer", customer_id: "c1", subject: "Called about a missing code", priority: "urgent", message: "They rang: the code did not arrive.", assignee_id: "u2", tagged_ids: ["u2", "u1"] });
    },
  );

  it(
    "a question for BitoCard is not handed to the team",
    slow,
    async () => {
      page();
      fireEvent.change(await screen.findByLabelText("Who is it for?"), { target: { value: "reseller" } });
      expect(screen.queryByText("Hand it to")).toBeNull();
      expect(screen.queryByPlaceholderText("Email, name or phone")).toBeNull();
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Webhooks failing" } });
      const editor = screen.getByRole("textbox", { name: "Your question" });
      editor.innerHTML = "<p>Deliveries fail since this morning.</p>";
      fireEvent.input(editor);
      fireEvent.click(screen.getByRole("button", { name: "Create ticket" }));
      await waitFor(() => expect(pushed).toContain("/support/t9"));
      const post = sent.find(call => call.method === "POST" && call.path === "/v1/support/tickets");
      expect(post?.body).toMatchObject({ requester: "reseller", subject: "Webhooks failing" });
      expect(post?.body).not.toHaveProperty("tagged_ids");
      expect(post?.body).not.toHaveProperty("customer_id");
    },
  );
});
