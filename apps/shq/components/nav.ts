import {
  BadgePercent,
  Banknote,
  BarChart3,
  Bell,
  BellRing,
  Building,
  Code2,
  CreditCard,
  FileClock,
  ScrollText,
  Gauge,
  House,
  KeyRound,
  LifeBuoy,
  MessagesSquare,
  Headset,
  Cpu,
  Bot,
  Inbox,
  MessageSquarePlus,
  Landmark,
  ListOrdered,
  MessageSquareWarning,
  Package,
  Percent,
  PieChart,
  Plug,
  ReceiptText,
  Settings,
  ShieldCheck,
  Sparkles,
  Store,
  type LucideIcon,
  TrendingUp,
  UserCog,
  Users,
  Globe,
  Gift,
  GraduationCap,
  Rocket,
  Smartphone,
  Wallet,
  Webhook,
} from "lucide-react";

export type ShqSection = "home" | "orders" | "catalogue" | "wallet" | "store" | "reports" | "support" | "integrations" | "developers" | "guides" | "helen" | "team" | "settings";
export type ShqNavItem = { key: ShqSection; label: string; href: string; icon: LucideIcon };
export type ShqSubNavItem = { label: string; href: string; icon?: LucideIcon };

/** The left rail, in order. */
export const sections: ShqNavItem[] = [
  { key: "home", label: "Home", href: "/", icon: House },
  { key: "orders", label: "Orders", href: "/orders", icon: ReceiptText },
  { key: "catalogue", label: "Catalogue", href: "/catalogue", icon: Package },
  { key: "wallet", label: "Wallet", href: "/wallet", icon: Wallet },
  { key: "store", label: "Store", href: "/store", icon: Store },
  { key: "reports", label: "Reports", href: "/reports", icon: PieChart },
  { key: "support", label: "Support", href: "/support", icon: LifeBuoy },
  { key: "integrations", label: "Integrations", href: "/integrations", icon: Plug },
  { key: "developers", label: "Developers", href: "/developers", icon: Code2 },
  { key: "guides", label: "Guides", href: "/guides", icon: GraduationCap },
  { key: "helen", label: "Helen", href: "/helen", icon: Sparkles },
  { key: "team", label: "Team", href: "/team", icon: Users },
  { key: "settings", label: "Settings", href: "/settings", icon: Settings },
];

/** Each section's menu (the second column). A new SHQ page is a folder in `app/(console)` plus its entry here. */
export const menus: Record<ShqSection, { title: string; items: ShqSubNavItem[] }> = {
  home: {
    title: "Home",
    items: [
      { label: "Overview", href: "/", icon: BarChart3 },
      { label: "Notifications", href: "/notifications", icon: Bell },
    ],
  },
  orders: {
    title: "Orders",
    items: [
      { label: "All orders", href: "/orders", icon: ListOrdered },
      { label: "Order product", href: "/orders/new", icon: Sparkles },
      { label: "Disputes", href: "/disputes", icon: MessageSquareWarning },
      { label: "Gifts", href: "/gifts", icon: Gift },
      { label: "Cards sold to you", href: "/gift-card-sales", icon: Gift },
      { label: "Airtime trades", href: "/airtime-trades", icon: Smartphone },
      { label: "Virtual cards", href: "/virtual-cards", icon: CreditCard },
    ],
  },
  catalogue: {
    title: "Catalogue",
    items: [
      { label: "Products", href: "/catalogue", icon: Package },
      { label: "Pricing", href: "/catalogue/pricing", icon: BadgePercent },
    ],
  },
  wallet: {
    title: "Wallet",
    items: [
      { label: "Balance", href: "/wallet", icon: Wallet },
      { label: "Top-ups", href: "/wallet/top-ups", icon: CreditCard },
      { label: "Virtual accounts", href: "/wallet/reserved-accounts", icon: Landmark },
      { label: "Cards", href: "/wallet/cards", icon: CreditCard },
      { label: "Withdrawals", href: "/wallet/payouts", icon: Banknote },
      { label: "Payout bank accounts", href: "/wallet/bank-accounts", icon: Building },
      { label: "Invoices", href: "/wallet/invoices", icon: ReceiptText },
      { label: "BitoCard fees", href: "/wallet/fees", icon: Percent },
    ],
  },

  store: {
    title: "Store",
    items: [
      { label: "Your stores", href: "/store", icon: Store },
      { label: "Customers", href: "/store/customers", icon: Users },
      { label: "Domains", href: "/store/domains", icon: Globe },
    ],
  },
  reports: {
    title: "Reports",
    items: [
      { label: "P&L", href: "/reports", icon: PieChart },
      { label: "Growth", href: "/reports/growth", icon: TrendingUp },
      { label: "Statements", href: "/reports/statements", icon: ReceiptText },
    ],
  },
  support: {
    title: "Support",
    items: [
      { label: "Tickets", href: "/support", icon: Inbox },
      { label: "Chats", href: "/support/chats", icon: MessagesSquare },
      { label: "New ticket", href: "/support/new", icon: MessageSquarePlus },
      { label: "Chat with BitoCard", href: "/support/bitocard", icon: Headset },
      { label: "Assistants", href: "/support/assistants", icon: Bot },
      { label: "AI keys", href: "/support/ai", icon: Cpu },
    ],
  },
  integrations: { title: "Integrations", items: [{ label: "Your integrations", href: "/integrations", icon: Plug }] },
  developers: {
    title: "Developers",
    items: [
      { label: "Overview", href: "/developers", icon: Gauge },
      { label: "API keys", href: "/developers/keys", icon: KeyRound },
      { label: "Webhooks", href: "/developers/webhooks", icon: Webhook },
      { label: "API logs", href: "/developers/logs", icon: ScrollText },
      { label: "Events", href: "/developers/events", icon: FileClock },
    ],
  },
  guides: {
    title: "Guides",
    items: [
      { label: "All guides", href: "/guides", icon: GraduationCap },
      { label: "Sell through the API", href: "/guides/api", icon: Code2 },
      { label: "Build your store", href: "/guides/store", icon: Rocket },
    ],
  },
  helen: { title: "Helen", items: [{ label: "Ask Helen", href: "/helen", icon: Sparkles }] },
  team: { title: "Team", items: [{ label: "Members", href: "/team", icon: Users }] },
  settings: {
    title: "Settings",
    items: [
      { label: "Business", href: "/settings", icon: Building },
      { label: "Identity check", href: "/settings/verification", icon: ShieldCheck },
      { label: "Preferences", href: "/settings/preferences", icon: Bell },
      { label: "Notifications", href: "/settings/notifications", icon: BellRing },
      { label: "Your profile", href: "/settings/profile", icon: UserCog },
      { label: "Security", href: "/settings/security", icon: KeyRound },
    ],
  },
};
