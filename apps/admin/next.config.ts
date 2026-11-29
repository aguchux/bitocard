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
    ];
  },
});
