// Storefront > Spin and win's Customers card: who is still spinning and who has won it all, and operations resetting
// one customer, or everyone who has won it, with a reason.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/storefront/spins" }));

const { CustomerProgress } = await import("@/components/spin-progress");

const slow = { timeout: 10000 };
let posts: Array<{ path: string; body: Record<string, unknown> }>;
let reads: URL[];

const row = (id: string, email: string, won: string, finished: boolean) => ({ object: "spin_allowance", id, mode: "live", customer: { id: `c-${id}`, email }, currency: "NGN", country: "NG", won: Number(won), goal: 100000, spins: 20, finished, updated_at: "2026-11-28T10:00:00.000Z" });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  posts = [];
  reads = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    if (input.method === "POST") {
      posts.push({ path: url.pathname, body: await input.json() });
      return Response.json({ object: "spin_reset", mode: "live", reset: 1 });
    }
    if (url.pathname === "/v1/admin/spins/allowances") {
      reads.push(url);
      return Response.json({ object: "list", data: [row("a1", "won@example.com", "100000", true), row("a2", "spinning@example.com", "42000", false)], finished: 1 });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Spin and win customers", () => {
  test("shows each customer's progress, and resets one who has won it all with a reason", async () => {
    render(
      <AdminProviders>
        <CustomerProgress mode="live" editable />
      </AdminProviders>,
    );
    expect((await screen.findAllByText("won@example.com", {}, slow)).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Won it all").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Spinning").length).toBeGreaterThan(0);
    const resets = screen.getAllByRole("button", { name: "Reset" });
    expect(resets.length).toBeGreaterThan(0);
    fireEvent.click(resets[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Promotion extended" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(posts).toEqual([{ path: "/v1/admin/spins/allowances/a1/reset", body: { reason: "Promotion extended" } }]));
  });

  test("resets everyone who has won it all in the mode", async () => {
    render(
      <AdminProviders>
        <CustomerProgress mode="live" editable />
      </AdminProviders>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Reset everyone who won (1)" }, slow));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "New month, new round" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset everyone" }));
    await waitFor(() => expect(posts).toEqual([{ path: "/v1/admin/spins/reset-finished", body: { mode: "live", reason: "New month, new round" } }]));
  });

  test("filters by progress, and support cannot reset", async () => {
    render(
      <AdminProviders>
        <CustomerProgress mode="live" editable={false} />
      </AdminProviders>,
    );
    expect((await screen.findAllByText("won@example.com", {}, slow)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Reset/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "finished" } });
    await waitFor(() => expect(reads.some(url => url.searchParams.get("finished") === "true")).toBe(true));
  });
});
