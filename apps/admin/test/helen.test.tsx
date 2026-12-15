// Support > Helen: asking a question starts a conversation (shown with what Helen read, as links into the admin app),
// a conversation opens from the list, and the index card shows what she reads; and on tickets and chats, @Helen
// questions show Helen is answering until her note comes.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";
import { ChatPanel } from "@bitocard/admin-ui";
import { helenAnswering, mentionsHelen } from "@bitocard/api-client/admin";

let search = new URLSearchParams();
const replaced: string[] = [];
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: () => undefined,
    replace: (href: string) => {
      replaced.push(href);
      search = new URLSearchParams(href.split("?")[1] ?? "");
    },
    prefetch: () => undefined,
  }),
  useParams: () => ({}),
  useSearchParams: () => search,
  usePathname: () => "/helen",
}));

const { default: HelenPage } = await import("@/app/(console)/helen/page");
const { default: HelenIndexPage } = await import("@/app/(console)/helen/sources/page");

const slow = { timeout: 10000 };
let asked: Array<Record<string, unknown>>;
const thread = {
  object: "helen_thread",
  id: "th1",
  title: "How do bank deposits get credited?",
  created_at: "2026-12-04T10:00:00.000Z",
  updated_at: "2026-12-04T10:00:05.000Z",
  messages: [
    { id: "m1", role: "user", body: "How do bank deposits get credited?", sources: [], tools: [], created_at: "2026-12-04T10:00:00.000Z" },
    { id: "m2", role: "assistant", body: "## Bank deposits\nFinance credits it **once the money is in the bank** [1].\n\n| Field | Value |\n|---|---:|\n| Deposit | BD-000001 [2] |\n| Amount | NGN 5,000.00 |\n\n- See /orders/bank-deposits\n- <script>alert(1)</script> and [bad](javascript:alert(1))\n\n[Open bank deposits](/orders/bank-deposits) · [Read the docs](https://docs.bitocard.com)", sources: [{ n: 1, source: "guide", source_id: "AGENTS.md#bank", title: "AGENTS.md › Bank deposits", link: null }, { n: 2, source: "bank_deposit", source_id: "b1", title: "Bank deposit BD-000001", link: "/orders/bank-deposits" }], tools: [{ name: "search" }], created_at: "2026-12-04T10:00:05.000Z" },
  ],
};

beforeEach(() => {
  asked = [];
  replaced.length = 0;
  search = new URLSearchParams();
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Ngozi Eze", email: "ngozi@bitocard.com", roles: ["operations"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname === "/v1/admin/helen") return ok({ object: "helen_settings", enabled: true, reason: null, model: "anthropic:claude-sonnet-5-5", embedding_model: "text-embedding-3-small" });
    if (url.pathname === "/v1/admin/helen/threads") return ok({ object: "list", data: asked.length ? [thread] : [], has_more: false });
    if (url.pathname === "/v1/admin/helen/threads/th1") return ok(thread);
    if (url.pathname === "/v1/admin/helen/messages") {
      asked.push(await input.json());
      return ok(thread);
    }
    if (url.pathname === "/v1/admin/helen/index")
      return ok({ object: "helen_index", embedding_model: "text-embedding-3-small", running: false, sources: [{ kind: "guide", label: "Guides (AGENTS.md, PLANS.md, docs)", roles: [], records: 120, pieces: 400, embedded: 400, indexed_to: null, last_run_at: "2026-12-04T09:50:00.000Z", swept_at: null, last_error: null }], coverage: { tables: 4, indexed: [{ model: "Order", kind: "order" }], left_out: [{ reason: "secret", label: "holds secrets or hashes", models: ["StockCode", "Session"] }], unclassified: ["NewTable"] } });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Support > Helen", () => {
  test("what Helen reads is its own page, not under the conversation", async () => {
    render(
      <AdminProviders>
        <AdminGate>
          <HelenIndexPage />
        </AdminGate>
      </AdminProviders>,
    );
    expect(await screen.findByText(/120 records and guide sections in 400 pieces/, undefined, slow)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update now" })).toBeTruthy();
    expect(screen.queryByLabelText("Your question")).toBeNull();
    // Every table: read, left out with why, or (a new migration) not yet decided.
    expect(screen.getByText("4 tables: 1 read by Helen, 2 left out on purpose, 1 not yet decided.")).toBeTruthy();
    expect(screen.getByText(/Not yet decided: NewTable/)).toBeTruthy();
    expect(screen.getByText("Left out: holds secrets or hashes (2)")).toBeTruthy();
  });

  test("asking starts a conversation, shown with what Helen read and links into the admin app", async () => {
    render(
      <AdminProviders>
        <AdminGate>
          <HelenPage />
        </AdminGate>
      </AdminProviders>,
    );
    expect(await screen.findByText("Ask Helen anything about BitoCard", undefined, slow)).toBeTruthy();
    expect(screen.queryByText(/records and guide sections/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "How do bank deposits get credited?" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(asked).toEqual([{ message: "How do bank deposits get credited?" }]), slow);
    await waitFor(() => expect(replaced).toContain("/helen?thread=th1"), slow);
  });

  test("an open conversation shows Helen’s answer, its sources and its links", async () => {
    search = new URLSearchParams("thread=th1");
    asked.push({});
    render(
      <AdminProviders>
        <AdminGate>
          <HelenPage />
        </AdminGate>
      </AdminProviders>,
    );
    // Her Markdown drawn as rich text: a heading, bold, a table, a list, links, citations and action buttons.
    expect(await screen.findByRole("heading", { name: "Bank deposits" }, slow)).toBeTruthy();
    expect(screen.getByText("once the money is in the bank").tagName).toBe("STRONG");
    expect(screen.getByRole("columnheader", { name: "Value" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "NGN 5,000.00" }).getAttribute("style")).toContain("right");
    expect(screen.getAllByRole("link", { name: "/orders/bank-deposits" })[0].getAttribute("href")).toBe("/orders/bank-deposits");
    expect(screen.getByRole("link", { name: "2" }).getAttribute("href")).toBe("/orders/bank-deposits");
    expect(screen.getByRole("link", { name: "Open bank deposits" }).getAttribute("href")).toBe("/orders/bank-deposits");
    const docs = screen.getByRole("link", { name: "Read the docs" });
    expect([docs.getAttribute("href"), docs.getAttribute("target"), docs.getAttribute("rel")]).toEqual(["https://docs.bitocard.com", "_blank", "noopener noreferrer"]);
    // Anything else is only words: no script, no javascript: link.
    expect(document.querySelector("script")).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "bad" })).toBeNull();
    expect(screen.getByText("What Helen read (2)")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Bank deposit BD-000001" }).getAttribute("href")).toBe("/orders/bank-deposits");
    expect(screen.getAllByText("How do bank deposits get credited?").length).toBeGreaterThan(1);
  });
});

describe("@Helen on tickets and chats", () => {
  test("a question to Helen is waiting until her answer comes", () => {
    expect(mentionsHelen("@Helen why is this stuck?")).toBe(true);
    expect(mentionsHelen("mail me@helen.com")).toBe(false);
    const asking = [{ author: "bitocard", author_name: "Ngozi", body: "@helen what is this?" }];
    expect(helenAnswering(asking)).toBe(true);
    expect(helenAnswering([...asking, { author: "bot", author_name: "Helen", body: "A draft", draft: true }])).toBe(true);
    expect(helenAnswering([...asking, { author: "bot", author_name: "Helen", body: "It is with the supplier." }])).toBe(false);
    expect(helenAnswering([{ author: "customer", author_name: "Chidi", body: "Hello" }])).toBe(false);
  });

  test("the chat panel marks team-only notes, leaves drafts out of the thread and says Helen is answering", () => {
    render(
      <ChatPanel
        side="bitocard"
        messages={[
          { id: "1", author: "customer", author_name: "Chidi", body: "My code fails.", created_at: "2026-12-04T10:00:00.000Z" },
          { id: "2", author: "bitocard", author_name: "Ngozi", body: "@helen any idea?", visibility: "staff", created_at: "2026-12-04T10:01:00.000Z" },
          { id: "3", author: "bot", author_name: "Helen", body: "Please send a photo.", visibility: "staff", draft: true, created_at: "2026-12-04T10:02:00.000Z" },
        ]}
        onSend={async () => true}
        hint="Write @Helen to ask Helen"
        thinking="Helen is looking into it…"
      />,
    );
    expect(screen.getByText("Team only")).toBeTruthy();
    expect(screen.queryByText("Please send a photo.")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Helen is looking into it…");
    expect(screen.getByText(/Write @Helen to ask Helen/)).toBeTruthy();
  });
});
