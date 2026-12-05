import { createNextConfig } from "@bitocard/next-config";

export default createNextConfig({
  indexable: false,
  async redirects() {
    return [
      // Crypto has left BitoCard and its admin routes are gone, so old links to these pages go home. Customers' payouts
      // (Safe pay) left with the Shop.
      { source: "/crypto", destination: "/", permanent: false },
      { source: "/crypto/:path*", destination: "/", permanent: false },
      // BitoCard Shop and B2B reselling have left BitoCard for Udozo (docs/UDOZO_SPINOFF_PLAN.md): their admin routes
      // answer only Udozo's API, so old links and bookmarks land on the overview.
      { source: "/classifieds", destination: "/", permanent: false },
      { source: "/classifieds/:path*", destination: "/", permanent: false },
      { source: "/reports/resale", destination: "/reports", permanent: false },
      // Ticket notices once linked to /support/tickets/<id>; the page is /support/<id>.
      { source: "/support/tickets/:id", destination: "/support/:id", permanent: true },
      { source: "/support/assistants/who-answers", destination: "/support/assistants", permanent: false },
      // Helen has her own section (5 December 2026): Ask Helen and her index moved from Support.
      { source: "/support/helen", destination: "/helen", permanent: true },
      { source: "/support/helen-index", destination: "/helen/sources", permanent: true },
      // helen.bitocard.com is the short way to her: it opens her section on the admin app, where admins are signed in
      // (the admin session cookie is host-only, so Helen is never served on her own host).
      { source: "/:path*", has: [{ type: "host", value: "helen.bitocard.com" }], destination: "https://admin.bitocard.com/helen/:path*", permanent: false },
    ];
  },
});
