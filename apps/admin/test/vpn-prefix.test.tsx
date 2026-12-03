// Reseller page > Stores: what a store's VPN usernames start with, and the prefix rule.
import { describe, expect, it } from "vitest";
import { parseVpnPrefix } from "@/components/vpn-prefix";

describe("VPN username prefix", () => {
  it("takes 2 to 10 lower-case letters and digits starting with a letter, and blank for bito", () => {
    expect(parseVpnPrefix("")).toBeNull();
    expect(parseVpnPrefix("  Ada ")).toBe("ada");
    expect(parseVpnPrefix("shop24")).toBe("shop24");
    expect(parseVpnPrefix("a")).toBeUndefined();
    expect(parseVpnPrefix("4shop")).toBeUndefined();
    expect(parseVpnPrefix("ada_shop")).toBeUndefined();
    expect(parseVpnPrefix("abcdefghijk")).toBeUndefined();
  });
});
