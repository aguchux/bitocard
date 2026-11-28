// Pages show placeholders shaped like their content the moment they are asked for (a loading.tsx beside each page that
// waits on the API), and buttons carry the icon of what they do.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { iconForLabel } from "@/lib/button-icons";

const app = join(__dirname, "..", "app");

describe("loading placeholders", () => {
  test.each([
    "(app)/account",
    "(app)/account/wallet",
    "(app)/account/wallet/transactions",
    "(app)/account/wallet/deposits",
    "(app)/account/wallet/deposits/[id]",
    "(app)/account/orders",
    "(app)/account/orders/[id]",
    "(app)/account/catalog",
    "(app)/account/p/[key]",
    "(store)/catalogs",
    "(store)/catalogs/[slug]",
    "(store)/search",
    "(store)/p/[key]",
  ])("%s has a loading.tsx announcing itself as loading", route => {
    const file = join(app, route, "loading.tsx");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toMatch(/<SkeletonGroup label="[^"]+"/);
  });

  test("placeholders hold still for reduced motion and hide their shapes from screen readers", () => {
    const source = readFileSync(join(__dirname, "..", "components", "skeleton.tsx"), "utf8");
    expect(source).toContain("motion-reduce:animate-none");
    expect(source).toContain('role="status"');
    expect(source).toContain('aria-hidden="true"');
  });
});

describe("button icons", () => {
  test("money and account actions have one; unknown words none", () => {
    for (const label of ["Add funds", "Move money", "Bank deposit", "Get my account number", "Copy account number", "Sign in", "Send verification code", "Save", "Change password", "Remove"]) {
      expect(iconForLabel(label)).not.toBeNull();
    }
    expect(iconForLabel("Ababa")).toBeNull();
  });

  test("the app's rules and the website's are the same", () => {
    const web = readFileSync(join(__dirname, "..", "lib", "button-icons.ts"), "utf8");
    const app = readFileSync(join(__dirname, "..", "..", "..", "mobile", "bitocard", "src", "components", "button-icons.ts"), "utf8");
    const rules = (source: string) => source.slice(source.indexOf("const rules"), source.indexOf("export function"));
    expect(rules(web)).toBe(rules(app));
  });
});
