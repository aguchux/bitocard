// Helen > Implementation guides: SHQ's wizards with a draft waiting (Helen's, with her note), previewed as SHQ shows
// it, edited step by step, saved and published by operations; support only reads.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({ key: "api" }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/helen/guides/api",
}));

const { default: GuidesPage } = await import("@/app/(console)/helen/guides/page");
const { default: GuidePage } = await import("@/app/(console)/helen/guides/[key]/page");

const slow = { timeout: 15000 };
let roles: string[];
let calls: Array<{ method: string; path: string; body: unknown }>;

const step = (id: string, title: string, over: object = {}) => ({ id, title, summary: `${title} summary`, body: "Body for {{business}}.", screen: null, shows: [], code: [], tips: [], links: [], checks: [], ...over });
const published = { title: "Sell from your own website or app", intro: "Intro", steps: [step("how-it-works", "How it works"), step("quote", "Lock the price with a quote", { checks: ["test_order"] })] };
const guide = () => ({
  object: "implementation_guide",
  key: "api",
  version: 0,
  published_at: null,
  default: true,
  published,
  draft: { content: { ...published, steps: [published.steps[0], { ...published.steps[1], summary: "A quote holds the price for 10 minutes." }] }, by: "helen", by_id: null, note: "Obi: shorter summary", updated_at: "2026-12-06T09:00:00.000Z" },
  versions: [],
  checks: [
    { key: "test_order", label: "A sandbox order was placed" },
    { key: "test_key", label: "A sandbox API key exists" },
  ],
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
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    const body = input.method === "GET" ? null : await input.clone().json().catch(() => null);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Obi Eze", email: "obi@bitocard.com", roles, authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname.startsWith("/v1/admin/guides")) calls.push({ method: input.method, path: url.pathname, body });
    if (url.pathname === "/v1/admin/guides")
      return ok({ object: "list", data: [{ object: "implementation_guide", key: "api", title: published.title, version: 0, published_at: null, steps: 2, default: true, draft: { by: "helen", updated_at: "2026-12-06T09:00:00.000Z" } }, { object: "implementation_guide", key: "store", title: "Build your store on BitoCard", version: 2, published_at: "2026-12-05T09:00:00.000Z", steps: 13, default: false, draft: null }] });
    if (url.pathname === "/v1/admin/guides/api") return ok(guide());
    if (url.pathname === "/v1/admin/guides/api/draft") return ok(guide());
    if (url.pathname === "/v1/admin/guides/api/publish") return ok({ ...guide(), draft: null, version: 1, default: false });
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

describe("Helen > Implementation guides", () => {
  test("lists both guides with Helen's draft waiting", slow, async () => {
    show(<GuidesPage />);
    expect(await screen.findByText("Sell from your own website or app")).toBeTruthy();
    expect(screen.getByText("Helen’s draft waiting")).toBeTruthy();
    expect(screen.getByText("Version 2")).toBeTruthy();
  });

  test("previews Helen's draft as SHQ shows it, edits a step, saves and publishes", slow, async () => {
    show(<GuidePage />);
    expect(await screen.findByText("Helen drafted changes")).toBeTruthy();
    expect(screen.getByText("“Obi: shorter summary”")).toBeTruthy();
    expect(screen.getByText("Body for Ada Digital.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Lock the price with a quote/ }));
    expect(screen.getByText("A quote holds the price for 10 minutes.")).toBeTruthy();
    expect(screen.getByText(/Ticked off when: a sandbox order was placed/)).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Edit step" }));
    fireEvent.change(screen.getByLabelText("Title", { selector: "#step-quote-title" }), { target: { value: "Get a quote" } });
    expect((screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(calls.find(call => call.method === "PUT")?.path).toBe("/v1/admin/guides/api/draft"));
    const saved = calls.find(call => call.method === "PUT")!.body as { content: { steps: Array<{ title: string }> } };
    expect(saved.content.steps[1].title).toBe("Get a quote");

    await waitFor(() => expect((screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(calls.some(call => call.method === "POST" && call.path === "/v1/admin/guides/api/publish")).toBe(true));
  });

  test("support reads without editing", slow, async () => {
    roles = ["support"];
    show(<GuidePage />);
    expect(await screen.findByText("Helen drafted changes")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Edit step" })).toBeNull();
  });
});
