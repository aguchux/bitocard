// Settings > Markets > Phone verification: the market's SMS providers, ranked; codes go through the first switched on.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/settings/markets" }));

const { SmsProvider } = await import("@/app/(console)/settings/markets/sms-provider");

let patches: Array<Record<string, unknown>>;

beforeEach(() => {
  patches = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    if (url.pathname === "/v1/admin/countries/NG" && input.method === "PATCH") {
      const body = await input.json();
      patches.push(body);
      return Response.json({ object: "country", code: "NG", sms_providers: body.sms_providers, categories: [] });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (providers: Array<"termii" | "africas_talking">, editable = true) =>
  render(
    <AdminProviders>
      <SmsProvider code="NG" providers={providers} editable={editable} />
    </AdminProviders>,
  );

describe("Market SMS providers", () => {
  test("ranks, adds and removes providers", async () => {
    show(["termii"]);
    expect((screen.getByRole("switch", { name: "Use Termii" }) as HTMLButtonElement).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("switch", { name: "Use Africa’s Talking" }));
    await waitFor(() => expect(patches.at(-1)).toEqual({ sms_providers: ["termii", "africas_talking"] }));
    cleanup();
    show(["termii", "africas_talking"]);
    fireEvent.click(screen.getByRole("button", { name: "Move Africa’s Talking up" }));
    await waitFor(() => expect(patches.at(-1)).toEqual({ sms_providers: ["africas_talking", "termii"] }));
    fireEvent.click(screen.getByRole("switch", { name: "Use Termii" }));
    await waitFor(() => expect(patches.at(-1)).toEqual({ sms_providers: ["africas_talking"] }));
  });

  test("with none on it says no codes are sent; viewers cannot change it", () => {
    show([], false);
    expect(screen.getByText(/this market sends no phone codes/)).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Use Termii" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
