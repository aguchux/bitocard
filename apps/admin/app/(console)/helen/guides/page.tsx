"use client";

import { Badge, Card, ErrorState, errorMessage, formatDateTime, PageHeader, Skeleton } from "@bitocard/admin-ui";
import { AdminShell, AppLink } from "@bitocard/admin-ui/shell";
import { useAdminGuidesQuery } from "@bitocard/api-client/admin";

/** Helen > Implementation guides: SHQ's step-by-step wizards for resellers, with any draft waiting to be published. */
export default function GuidesPage() {
  const query = useAdminGuidesQuery();
  return (
    <AdminShell section="helen" current="/helen/guides" crumbs={[{ label: "Helen", href: "/helen" }, { label: "Implementation guides" }]}>
      <PageHeader
        title="Implementation guides"
        description="The step-by-step wizards resellers follow in SHQ (Guides): selling through the API, and building a store on BitoCard. Operations edit them here; Helen drafts changes when asked. Nothing reaches resellers until it is published."
      />
      {query.isError && !query.data ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {query.data
            ? query.data.data.map(guide => (
                <AppLink key={guide.key} href={`/helen/guides/${guide.key}`} className="block">
                  <Card className="h-full p-5 transition-shadow hover:shadow-lg">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">{guide.key === "api" ? "API (own website or app)" : "Hosted store"}</p>
                    <h2 className="mt-1 text-lg font-bold text-ink">{guide.title}</h2>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                      <Badge tone={guide.default ? "grey" : "green"}>{guide.default ? "Default guide" : `Version ${guide.version}`}</Badge>
                      <span className="text-muted">{`${guide.steps} steps`}</span>
                      {guide.draft ? <Badge tone={guide.draft.by === "helen" ? "blue" : "amber"}>{guide.draft.by === "helen" ? "Helen’s draft waiting" : "Draft waiting"}</Badge> : null}
                    </div>
                    {guide.published_at ? <p className="mt-2 text-xs text-muted">{`Published ${formatDateTime(guide.published_at)}`}</p> : null}
                  </Card>
                </AppLink>
              ))
            : [0, 1].map(item => <Skeleton key={item} className="h-36 rounded-2xl" />)}
        </div>
      )}
    </AdminShell>
  );
}
