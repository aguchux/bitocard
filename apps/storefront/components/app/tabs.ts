import { Home, LayoutGrid, ReceiptText, UserRound, Wallet, type LucideIcon } from "lucide-react";

export type AppTab = { href: string; label: string; icon: LucideIcon };

/** The customer account app's places. */
export const appTabs: AppTab[] = [
  { href: "/account", label: "Home", icon: Home },
  { href: "/account/catalog", label: "Catalog", icon: LayoutGrid },
  { href: "/account/orders", label: "Orders", icon: ReceiptText },
  { href: "/account/wallet", label: "Wallet", icon: Wallet },
  { href: "/account/profile", label: "Account", icon: UserRound },
];

/** Which tab a path belongs to: Home is exact; product pages belong to the catalogue. Null when it is no tab's. */
export function activeTab(pathname: string) {
  if (pathname === "/account") return "/account";
  if (pathname.startsWith("/account/p/")) return "/account/catalog";
  if (pathname.startsWith("/account/verification")) return "/account/profile";
  if (pathname.startsWith("/account/disputes")) return "/account/orders";
  if (pathname.startsWith("/account/support")) return "/account/profile";
  if (pathname.startsWith("/account/gifts")) return "/account/profile";
  return appTabs.find(tab => tab.href !== "/account" && pathname.startsWith(tab.href))?.href ?? null;
}
