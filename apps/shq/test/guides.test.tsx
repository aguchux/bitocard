// SHQ's Guides: the two guides with the account's progress, and a wizard that opens at the first step not done, fills in
// the reseller's own values, ticks steps off from the account's records, lets a step without checks be marked as read,
// moves with Next, Back and the arrow keys, and opens the step a link asks for.
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/guides" }));
vi.mock("@/components/shq-shell", () => ({ ShqShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/reseller", () => ({ useReseller: () => ({ membership: { role: "owner", reseller: { id: "r1", status: "pending" } }, mode: "test", setMode: () => undefined }) }));

const { GuideWizard, GuidesOverview, GuidesMenu } = await import("@/components/guides");

const step = (id: string, title: string, over: object = {}) => ({ id, title, summary: `${title} summary`, body: "Words with **bold** and `code`.", screen: null, shows: [], code: [], tips: [], links: [], checks: [], ...over });
const checks = { identity_verified: false, test_key: true, test_call: false } as Record<string, boolean>;
const guide = () => ({
  object: "implementation_guide",
  key: "api",
  version: 0,
  updated_at: null,
  title: "Sell from your own website or app",
  intro: "Selling as {{business}}.",
  steps: [
    step("how-it-works", "How it works"),
    step("sandbox-key", "Create a sandbox API key", { checks: ["test_key"], screen: { path: "/developers/keys", label: "Developers › API keys" }, shows: ["Press Create key."] }),
    step("first-call", "Make your first call", { checks: ["test_call"], code: [{ language: "bash", label: "cURL", code: "curl {{api_url}}/v1/account" }] }),
  ],
  checks,
  context: { api_url: "https://api.bitocard.com", docs_url: "https://docs.bitocard.com", store_url: "https://ada.bitocard.com", subdomain: "ada", currency: "NGN", country: "NG", business: "Ada Digital" },
});

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  window.localStorage.clear();
  window.history.replaceState(null, "", "/guides/api");
  globalThis.fetch = (async (input: Request) => {
    const url = new URL(input.url);
    if (url.pathname === "/v1/guides/api") return Response.json(guide());
    if (url.pathname === "/v1/guides")
      return Response.json({
        object: "list",
        data: [
          { object: "implementation_guide", key: "api", title: "Sell from your own website or app", intro: "API intro", version: 0, updated_at: null, steps: 14, tracked: 9, done: 2 },
          { object: "implementation_guide", key: "store", title: "Build your store on BitoCard", intro: "Store at {{subdomain}}", version: 0, updated_at: null, steps: 13, tracked: 9, done: 0 },
        ],
      });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found.", request_id: "req_1" } }, { status: 404 });
  }) as typeof fetch;
});
afterEach(cleanup);

const wrap = (node: ReactNode) => render(<AdminProviders>{node}</AdminProviders>);

describe("the guide wizard", () => {
  it("opens at the first step not done, ticks off checked steps and fills in the reseller's values", async () => {
    wrap(<GuideWizard guideKey="api" />);
    expect(await screen.findByText("Selling as Ada Digital.")).toBeTruthy();
    // How it works has no checks and is not marked read, so the wizard starts there.
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("How it works");
    expect(screen.getByRole("button", { name: /Step 2: Create a sandbox API key \(done\)/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Next: Create a sandbox API key/ }));
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Create a sandbox API key");
    expect(screen.getByText("Done on your account")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Developers" }).getAttribute("href")).toBe("/developers/keys");
    expect(window.location.search).toBe("?step=sandbox-key");
    // Moving on marked the first step read.
    expect(screen.getByRole("button", { name: /Step 1: How it works \(done\)/ })).toBeTruthy();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Make your first call");
    expect(screen.getByText("Not done yet")).toBeTruthy();
    expect(screen.getByText("curl https://api.bitocard.com/v1/account")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Finish/ }).getAttribute("href")).toBe("/guides");

    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Create a sandbox API key");
  });

  it("opens the step a link asks for, and keeps a step marked as read on this browser", async () => {
    window.history.replaceState(null, "", "/guides/api?step=first-call");
    const first = wrap(<GuideWizard guideKey="api" />);
    expect((await screen.findByRole("heading", { level: 2 })).textContent).toBe("Make your first call");
    fireEvent.click(screen.getByRole("button", { name: /Step 1: How it works/ }));
    fireEvent.click(screen.getByRole("button", { name: "Mark as read" }));
    expect(screen.getByRole("button", { name: "Marked as read" })).toBeTruthy();
    first.unmount();

    window.history.replaceState(null, "", "/guides/api");
    wrap(<GuideWizard guideKey="api" />);
    expect((await screen.findByRole("heading", { level: 2 })).textContent).toBe("Make your first call");
  });
});

describe("the guides list and header menu", () => {
  it("shows both guides with their progress", async () => {
    wrap(<GuidesOverview />);
    expect(await screen.findByText("Sell from your own website or app")).toBeTruthy();
    expect(screen.getByText("Build your store on BitoCard")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Continue/ }).getAttribute("href")).toBe("/guides/api");
    expect(screen.getByRole("link", { name: /Start the guide/ }).getAttribute("href")).toBe("/guides/store");
  });

  it("opens from the header with both guides", async () => {
    wrap(<GuidesMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Guides" }));
    expect(await screen.findByText("2 of 9 done")).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Build your store/ }).getAttribute("href")).toBe("/guides/store");
  });
});
