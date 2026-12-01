// Storefront > Spin and win: each market's wheel is 10 slots in its own currency and what each customer can win in all,
// typed in the currency's own units and saved as minor units; all 10 or none (none closes Spin and win there).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminProviders } from "@bitocard/admin-ui/shell";
import type { Country } from "@bitocard/api-client/admin";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/storefront/spins" }));

const { readWheel, SpinWheelSlots } = await import("@/components/spin-wheel-slots");

let patches: Array<{ path: string; body: Record<string, unknown> }>;

const nigeria = (wheel: Partial<Country> = {}) => ({ code: "NG", name: "Nigeria", currency: "NGN", spin_slots: [], spin_total_minor: null, ...wheel }) as unknown as Country;

beforeEach(() => {
  patches = [];
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  vi.stubGlobal("fetch", async (input: Request) => {
    const url = new URL(input.url);
    if (input.method === "PATCH") {
      const body = await input.json();
      patches.push({ path: url.pathname, body });
      return Response.json({ ...nigeria(), ...body });
    }
    return Response.json({ error: { type: "not_found_error", code: "resource_missing", message: "Not found." } }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("reading the wheel typed", () => {
  const ten = ["10", "50", "20", "100", "10", "30", "40", "20", "10", "80"];
  test("all 10 slots and the total, as minor units of the currency", () => {
    expect(readWheel(ten, "1,000", "NGN")).toEqual({ slots: [1000, 5000, 2000, 10000, 1000, 3000, 4000, 2000, 1000, 8000], total: 100000 });
    expect(readWheel(["5", "10", ...ten.slice(2)], "500", "UGX")).toMatchObject({ slots: [5, 10, 20, 100, 10, 30, 40, 20, 10, 80], total: 500 });
  });
  test("none at all clears the wheel; anything partial or wrong says why", () => {
    expect(readWheel(Array(10).fill(""), "", "NGN")).toEqual({ slots: [], total: null });
    expect(readWheel(ten.slice(0, 9).concat(""), "1,000", "NGN")).toEqual({ error: expect.stringContaining("all 10 slots") });
    expect(readWheel(["0", ...ten.slice(1)], "1,000", "NGN")).toEqual({ error: expect.stringContaining("above zero") });
    expect(readWheel(ten, "", "NGN")).toEqual({ error: expect.stringContaining("win in all") });
    expect(readWheel(ten, "5", "NGN")).toEqual({ error: expect.stringContaining("smallest slot") });
  });
});

describe("a market's wheel", () => {
  test("not set: says Spin and win is closed there, and saves the slots and total typed", async () => {
    render(
      <AdminProviders>
        <SpinWheelSlots country={nigeria()} editable />
      </AdminProviders>,
    );
    expect(screen.getByText(/not set, so Spin and win is closed in Nigeria/)).toBeTruthy();
    const amounts = [10, 50, 20, 100, 10, 30, 40, 20, 10, 80];
    amounts.forEach((amount, index) => fireEvent.change(screen.getByLabelText(`Slot ${index + 1} in Nigeria`), { target: { value: String(amount) } }));
    fireEvent.change(screen.getByLabelText(/Each customer wins up to/), { target: { value: "1000" } });
    expect((screen.getByLabelText(/Each customer wins up to/) as HTMLInputElement).value).toBe("1,000");
    fireEvent.click(screen.getByRole("button", { name: "Save wheel" }));
    await waitFor(() =>
      expect(patches).toEqual([{ path: "/v1/admin/countries/NG", body: { spin_slots: amounts.map(amount => amount * 100), spin_total_minor: 100000 } }]),
    );
  });

  test("set: shows the saved slots in the currency's units; a partial wheel is refused before saving", async () => {
    render(
      <AdminProviders>
        <SpinWheelSlots country={nigeria({ spin_slots: [1000, 5000, 2000, 10000, 1000, 3000, 4000, 2000, 1000, 8000], spin_total_minor: 150000 })} editable />
      </AdminProviders>,
    );
    expect(screen.queryByText(/not set/)).toBeNull();
    expect((screen.getByLabelText("Slot 4 in Nigeria") as HTMLInputElement).value).toBe("100");
    expect((screen.getByLabelText(/Each customer wins up to/) as HTMLInputElement).value).toBe("1,500");
    fireEvent.change(screen.getByLabelText("Slot 4 in Nigeria"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save wheel" }));
    expect(await screen.findByText(/Fill in all 10 slots/)).toBeTruthy();
    expect(patches).toEqual([]);
  });

  test("support sees the wheel but cannot change it", () => {
    render(
      <AdminProviders>
        <SpinWheelSlots country={nigeria()} editable={false} />
      </AdminProviders>,
    );
    expect((screen.getByLabelText("Slot 1 in Nigeria") as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save wheel" })).toBeNull();
  });
});
