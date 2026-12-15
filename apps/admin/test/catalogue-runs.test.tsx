// Catalog > Suppliers' Nightly sync card: the latest run, each supplier's outcome, product counts linking to the
// products to list or unlist, what changed, and Run now for operations.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";
import { CatalogueRunsCard } from "@/components/catalogue-runs";

const slow = { timeout: 10000 };
let started = 0;

const run = {
  object: "catalogue_run",
  id: "run-1",
  trigger: "nightly",
  status: "done",
  started_at: new Date(Date.now() - 3600_000).toISOString(),
  finished_at: new Date(Date.now() - 3000_000).toISOString(),
  suppliers: { total: 3, done: 1, failed: 1, skipped: 1, waiting: 0 },
  summary: { listed_supplied: 120, listed_unsupplied: 4, unlisted_supplied: 37, unlisted_unsupplied: 9, went_off: 5, listed_went_off: 4, came_back: 2, new_unlisted: 6 },
  own: { synced: 1, failed: 0 },
  steps: [
    { supplier: "africas_talking", status: "skipped", result: null, error: "Africa's Talking has no API credentials configured.", started_at: null, finished_at: null },
    { supplier: "reloadly", status: "failed", result: null, error: "The supplier catalogue could not be fetched.", started_at: null, finished_at: null },
    { supplier: "vtpass", status: "done", result: { products_created: 2, offers_updated: 40, offers_withdrawn: 1 }, error: null, started_at: null, finished_at: null },
  ],
};

beforeEach(() => {
  started = 0;
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Obi Ops", email: "obi@bitocard.com", roles: ["operations"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname === "/v1/admin/catalogue-runs" && input.method === "POST") {
      started += 1;
      return ok({ ...run, id: "run-2", trigger: "admin", status: "running", finished_at: null, summary: null, already_running: false });
    }
    if (url.pathname === "/v1/admin/catalogue-runs") return ok({ object: "list", data: [run] });
    if (url.pathname === "/v1/admin/catalogue-runs/run-1") return ok({ ...run, changes: { went_off: [{ id: "p1", key: "pay_tv:NG:dstv:padi", name: "DStv Padi", listed: true }], came_back: [], new_unlisted: [{ id: "p2", key: "data:NG:mtn:1gb", name: "MTN 1GB", listed: false }] } });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the nightly catalogue sync card", () => {
  test("shows the latest run, links the counts to products, lists changes and runs it now", async () => {
    render(
      <AdminProviders>
        <AdminGate>
          <CatalogueRunsCard operator />
        </AdminGate>
      </AdminProviders>,
    );
    expect(await screen.findByText(/1 synced, 1 failed, 1 skipped of 3/, undefined, slow)).toBeTruthy();
    expect(screen.getByText("Synced")).toBeTruthy();
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText(/no API credentials configured/)).toBeTruthy();
    expect(screen.getByText("40 updated", { exact: false })).toBeTruthy();

    const unsupplied = screen.getByText("Listed, no supplier offers it").closest("a");
    expect(unsupplied?.getAttribute("href")).toBe("/catalog?listed=true&supplied=false");
    expect(screen.getByText("Offered, not listed").closest("a")?.getAttribute("href")).toBe("/catalog?listed=false&supplied=true");

    expect(await screen.findByText("DStv Padi", undefined, slow)).toBeTruthy();
    expect(screen.getByText("New and not listed")).toBeTruthy();
    expect(screen.getByText("MTN 1GB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Run now/ }));
    await waitFor(() => expect(started).toBe(1), slow);
  });

  test("support sees the runs without Run now", async () => {
    render(
      <AdminProviders>
        <AdminGate>
          <CatalogueRunsCard operator={false} />
        </AdminGate>
      </AdminProviders>,
    );
    expect(await screen.findByText(/1 synced/, undefined, slow)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Run now/ })).toBeNull();
  });
});
