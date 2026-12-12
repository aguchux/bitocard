// Orders > VTpass sandbox tests: a request for the chosen service and scenario, its request ID on the coverage list, and
// "Every scenario for this service" sending one request per scenario VTpass's sandbox has.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminGate, AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/orders/vtpass-sandbox",
}));

const { default: VtpassSandboxPage } = await import("@/app/(console)/orders/vtpass-sandbox/page");

const slow = { timeout: 10000 };
const all = ["success", "pending", "unexpected", "no_response", "timeout", "failed"];
let sent: Array<Record<string, unknown>>;

const services = [
  { key: "mtn", group: "Airtime Recharge", label: "MTN Airtime VTU", service_id: "mtn", kind: "airtime", scenarios: all },
  { key: "jamb", group: "Education", label: "JAMB PIN VENDING (UTME & Direct Entry)", service_id: "jamb", kind: "jamb", scenarios: ["success", "failed"] },
];

beforeEach(() => {
  sent = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    const ok = (value: unknown) => Response.json(value);
    if (url.pathname === "/v1/admin/auth/session") return ok({ object: "admin_session", admin: { object: "admin", id: "a1", name: "Ngozi Eze", email: "ngozi@bitocard.com", roles: ["operations"], authenticator: true, authenticator_required: false }, step_up_until: null });
    if (url.pathname.includes("notifications")) return ok({ object: "list", data: [], has_more: false, count: 0 });
    if (url.pathname === "/v1/admin/vtpass-sandbox") {
      const tests = sent.map((body, index) => ({
        object: "vtpass_sandbox_test",
        id: `t${index}`,
        service: body.service,
        service_id: body.service,
        label: "MTN Airtime VTU",
        group: "Airtime Recharge",
        scenario: body.scenario,
        scenario_label: body.scenario,
        request_id: `202612121030BCVT00000${index}`,
        status: "delivered",
        response_code: "000",
        response_description: "TRANSACTION SUCCESSFUL",
        transaction_id: `T${index}`,
        details: { number: "08011111111" },
        note: null,
        created_at: new Date().toISOString(),
        checked_at: null,
      })).reverse();
      return ok({ object: "vtpass_sandbox", sandbox: true, configured: true, services, tests });
    }
    if (url.pathname === "/v1/admin/vtpass-sandbox/tests" && input.method === "POST") {
      const body = await input.json();
      sent.push(body);
      return ok({ object: "vtpass_sandbox_test", id: `t${sent.length - 1}`, request_id: `202612121030BCVT00000${sent.length - 1}`, status: "delivered", response_code: "000" });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("VTpass sandbox tests", () => {
  test("sends a request and lists its request ID; every scenario sends one per scenario", async () => {
    render(
      <AdminProviders>
        <AdminGate>
          <VtpassSandboxPage />
        </AdminGate>
      </AdminProviders>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Send request" }, slow));
    expect(await screen.findByText(/Sent: request ID 202612121030BCVT000000/, undefined, slow)).toBeTruthy();
    expect(sent).toEqual([{ service: "mtn", scenario: "success" }]);
    await waitFor(() => expect(screen.getAllByText("202612121030BCVT000000").length).toBeGreaterThan(0), slow);

    fireEvent.change(screen.getByLabelText("Service"), { target: { value: "jamb" } });
    fireEvent.click(screen.getByRole("button", { name: "Every scenario for this service" }));
    await waitFor(() => expect(sent.slice(1)).toEqual([{ service: "jamb", scenario: "success" }, { service: "jamb", scenario: "failed" }]), slow);
    expect(await screen.findByText("Sent 2 of 2.", undefined, slow)).toBeTruthy();
  });
});
