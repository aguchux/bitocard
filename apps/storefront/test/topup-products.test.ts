// The Top up form's product lists read every page: the API gives at most 60 products a page, and a network listed last
// (MTN Nigeria's 29 data plans, after 59 of other networks) once showed only one plan.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { topUpProducts } from "@/lib/topup";
import { setRequest } from "./request";

beforeEach(() => {
  vi.stubEnv("API_URL", "http://api.test");
  setRequest({ host: "bitocard.com" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const product = (i: number, brand: string) => ({ id: `p${i}`, key: `data:NG:${brand}:${i}`, brand: { slug: brand } });

test("every page is read, and a network's own plans are asked for by brand", async () => {
  const all = [...Array.from({ length: 59 }, (_, i) => product(i, "airtel")), ...Array.from({ length: 29 }, (_, i) => product(100 + i, "mtn"))];
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input);
    urls.push(url.pathname + url.search);
    const brand = url.searchParams.get("brand");
    const list = brand ? all.filter(item => item.brand.slug === brand) : all;
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit"));
    return new Response(JSON.stringify({ object: "list", data: list.slice(offset, offset + limit), has_more: offset + limit < list.length }), { status: 200 });
  }));

  expect((await topUpProducts("data", "NG", "NGN")).length).toBe(88);
  expect(urls.at(-1)).toContain("offset=60");
  expect(urls.every(url => url.includes("limit=60"))).toBe(true);

  urls.length = 0;
  const mtn = await topUpProducts("data", "NG", "NGN", "mtn");
  expect(mtn).toHaveLength(29);
  expect(urls).toHaveLength(1);
  expect(urls[0]).toContain("brand=mtn");
});
