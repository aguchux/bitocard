// Helen in SHQ: the header's Ask Helen opens her panel, a suggestion is asked and her answer drawn with what she read;
// a request the API refuses calls her up with the error as context; a new failure on the account (her feed) is offered
// once; where she is off there is no button.
import { type ReactNode, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/orders" }));
vi.mock("@/components/reseller", () => ({ useReseller: () => ({ user: { id: "u1", name: "Ada" }, membership: { role: "owner", reseller: { id: "r1", status: "active" } }, mode: "test", setMode: () => undefined }) }));

const { HelenButton, HelenProvider } = await import("@/components/helen");
const { useGuidesQuery } = await import("@bitocard/api-client/reseller");

let enabled: boolean;
let attention: unknown[];
let asked: Array<Record<string, unknown>>;

const thread = (question: string, context: unknown = null) => ({
  object: "helen_thread",
  id: "11111111-1111-4111-8111-111111111111",
  title: question,
  created_at: "2026-12-06T09:00:00.000Z",
  updated_at: "2026-12-06T09:00:00.000Z",
  messages: [
    { id: "m1", role: "user", body: question, context, sources: [], created_at: "2026-12-06T09:00:00.000Z" },
    { id: "m2", role: "assistant", body: "Your sandbox wallet was **short** [1].\n\n[Open the call](/developers/logs/abc)", context: null, sources: [{ n: 1, source: "api_request", source_id: "abc", title: "API call POST /v1/orders", link: "/developers/logs/abc" }], created_at: "2026-12-06T09:00:01.000Z" },
  ],
});

beforeEach(() => {
  enabled = true;
  attention = [];
  asked = [];
  window.localStorage.clear();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  globalThis.fetch = (async (input: Request) => {
    const url = new URL(input.url);
    if (url.pathname === "/v1/helen") return Response.json({ object: "reseller_helen", enabled, reason: enabled ? null : "switched_off", daily_limit: 60, asked_today: 0 });
    if (url.pathname === "/v1/helen/attention") return Response.json({ object: "list", since: "x", now: "y", data: attention });
    if (url.pathname.startsWith("/v1/helen/threads/")) return Response.json(thread("Why did my last order fail?"));
    if (url.pathname === "/v1/helen/threads") return Response.json({ object: "list", data: [] });
    if (url.pathname === "/v1/helen/messages") {
      const body = (await input.json()) as Record<string, unknown>;
      asked.push(body);
      return Response.json(thread(String(body.message), body.context ?? null));
    }
    if (url.pathname === "/v1/guides") return Response.json({ error: { type: "invalid_request_error", code: "insufficient_funds", message: "Top up your wallet first.", request_id: "req_9" } }, { status: 402 });
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  }) as typeof fetch;
});
afterEach(cleanup);

const wrap = (node: ReactNode) => render(<AdminProviders><HelenProvider>{node}</HelenProvider></AdminProviders>);

/** A screen whose request the API refuses, a moment after SHQ opens (Helen is listening by then). */
function Failing() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 200);
    return () => clearTimeout(timer);
  }, []);
  useGuidesQuery(undefined, { skip: !ready });
  return null;
}

describe("Helen in SHQ", () => {
  it("opens from the header, asks a suggestion and draws her answer with what she read", async () => {
    wrap(<HelenButton />);
    fireEvent.click(await screen.findByRole("button", { name: /Ask Helen/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Why did my last order fail?" }));
    expect(await screen.findByText("short")).toBeTruthy();
    expect(asked[0]).toEqual({ message: "Why did my last order fail?" });
    expect(screen.getByRole("link", { name: /\[1\] API call POST \/v1\/orders/ }).getAttribute("href")).toBe("/developers/logs/abc");
    expect(screen.getByRole("link", { name: "Open the call" }).getAttribute("href")).toBe("/developers/logs/abc");
  });

  it("is called up when a request fails, with the error as context", async () => {
    wrap(
      <>
        <HelenButton />
        <Failing />
      </>,
    );
    await screen.findByRole("button", { name: /Ask Helen/ });
    expect(await screen.findByText("Something went wrong")).toBeTruthy();
    expect(screen.getByText("Top up your wallet first.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /Ask Helen/ }).at(-1)!);
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0].context).toMatchObject({ kind: "error", method: "GET", path: "/v1/guides", status: 402, code: "insufficient_funds", request_id: "req_9" });
    expect(String(asked[0].message)).toMatch(/insufficient_funds/);
  });

  it("offers a new failure on the account once", async () => {
    attention = [{ key: "order:o1", kind: "order_failed", title: "An order failed: MTN airtime", detail: "The number is not recognised.", link: "/orders/o1", at: "2026-12-06T09:00:00.000Z", ask: "Why did order o1 fail, and what should I do?" }];
    const first = wrap(<HelenButton />);
    expect(await screen.findByText("Helen noticed: An order failed: MTN airtime")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open it" }).getAttribute("href")).toBe("/orders/o1");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    first.unmount();
    wrap(<HelenButton />);
    await screen.findByRole("button", { name: /Ask Helen/ });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText(/Helen noticed/)).toBeNull();
  });

  it("shows no button where she is off", async () => {
    enabled = false;
    wrap(<HelenButton />);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByRole("button", { name: /Ask Helen/ })).toBeNull();
  });
});
