// Settings > Markets > account number gateways: Paystack can open them alone (no Flutterwave fallback, so no BVN check).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/settings/markets" }));

const { DvaPriority } = await import("@/app/(console)/settings/markets/dva-priority");

let patches: Array<Record<string, unknown>>;

beforeEach(() => {
  patches = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    if (url.pathname === "/v1/admin/countries/NG" && input.method === "PATCH") {
      const body = await input.json();
      patches.push(body);
      return Response.json({ object: "country", code: "NG", dva_gateway_priority: body.dva_gateway_priority, categories: [] });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Account number gateways", () => {
  test("Paystack can be the only gateway", async () => {
    render(
      <AdminProviders>
        <DvaPriority code="NG" priority={[]} enabled editable />
      </AdminProviders>,
    );
    fireEvent.change(screen.getByLabelText("First choice"), { target: { value: "paystack" } });
    expect((screen.getByLabelText("Second choice") as HTMLSelectElement).value).toBe("flutterwave");
    fireEvent.change(screen.getByLabelText("Second choice"), { target: { value: "none" } });
    fireEvent.click(screen.getByRole("button", { name: "Save priority" }));
    await waitFor(() => expect(patches).toEqual([{ dva_gateway_priority: ["paystack"] }]));
  });

  test("a saved single gateway shows None second, and saving it again is not offered", () => {
    render(
      <AdminProviders>
        <DvaPriority code="NG" priority={["paystack"]} enabled editable />
      </AdminProviders>,
    );
    expect((screen.getByLabelText("First choice") as HTMLSelectElement).value).toBe("paystack");
    expect((screen.getByLabelText("Second choice") as HTMLSelectElement).value).toBe("none");
    expect((screen.getByRole("button", { name: "Save priority" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
