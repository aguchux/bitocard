"use client";

import { RefreshCw } from "lucide-react";
import { Button, Card, CardHeader, DataTable, Notice, PageHeader, errorMessage, formatRelative } from "@bitocard/admin-ui";
import { AdminShell, can, useAdmin } from "@bitocard/admin-ui/shell";
import { type HelenCoverage, type HelenIndexSource, useHelenIndexQuery, useRunHelenIndexMutation } from "@bitocard/api-client/admin";

/** What Helen reads: each source's records, pieces and embeddings, and running the index now (operations). */
function IndexCard() {
  const admin = useAdmin();
  const index = useHelenIndexQuery();
  const [run, runState] = useRunHelenIndexMutation();
  const sources = index.data?.sources ?? [];
  const records = sources.reduce((sum, source) => sum + source.records, 0);
  const pieces = sources.reduce((sum, source) => sum + source.pieces, 0);
  const embedded = sources.reduce((sum, source) => sum + source.embedded, 0);
  return (
    <Card>
      <CardHeader
        title="What Helen reads"
        description={
          index.data
            ? `${records.toLocaleString("en-GB")} records and guide sections in ${pieces.toLocaleString("en-GB")} pieces; ${index.data.embedding_model ? `${embedded.toLocaleString("en-GB")} searchable by meaning (${index.data.embedding_model})` : "searched by words and references only (no embedding model)"}. Brought up to date every 10 minutes.`
            : "Loading…"
        }
        actions={
          can(admin, "operations") ? (
            <Button variant="secondary" size="sm" icon={<RefreshCw className="size-4" aria-hidden />} loading={runState.isLoading || index.data?.running} onClick={() => void run()}>
              Update now
            </Button>
          ) : null
        }
      />
      {runState.error ? <Notice tone="red">{errorMessage(runState.error)}</Notice> : null}
      <DataTable<HelenIndexSource>
        caption="Helen’s sources"
        rows={index.isLoading ? undefined : sources}
        loading={index.isLoading}
        error={index.error ? errorMessage(index.error) : null}
        onRetry={index.refetch}
        rowKey={row => row.kind}
        columns={[
          { key: "label", header: "Source", cell: row => <span className="font-medium text-ink">{row.label}</span> },
          { key: "records", header: "Records", align: "right", cell: row => row.records.toLocaleString("en-GB") },
          { key: "embedded", header: "By meaning", align: "right", hideOnMobile: true, cell: row => (row.pieces ? `${Math.round((row.embedded / row.pieces) * 100)}%` : "–") },
          { key: "run", header: "Last update", hideOnMobile: true, cell: row => (row.last_run_at ? formatRelative(row.last_run_at) : "Not yet") },
          { key: "error", header: "Problem", hideOnMobile: true, cell: row => (row.last_error ? <span className="text-red-700">{row.last_error.slice(0, 120)}</span> : "") },
        ]}
      />
    </Card>
  );
}

function Coverage() {
  const index = useHelenIndexQuery();
  return index.data?.coverage ? <CoverageCard coverage={index.data.coverage} /> : null;
}

/**
 * How much of the database Helen covers: every table is read by one of her sources or left out for a reason (secrets,
 * plumbing, the ledger…); a table nobody classified (a new migration) is shown in red until it is.
 */
function CoverageCard({ coverage }: { coverage: HelenCoverage }) {
  const leftOut = coverage.left_out.reduce((sum, group) => sum + group.models.length, 0);
  return (
    <Card>
      <CardHeader title="Database coverage" description={`${coverage.tables} tables: ${coverage.indexed.length} read by Helen, ${leftOut} left out on purpose${coverage.unclassified.length ? `, ${coverage.unclassified.length} not yet decided` : ""}.`} />
      {coverage.unclassified.length ? (
        <Notice tone="red">
          Not yet decided: {coverage.unclassified.join(", ")}. Give each a source in Helen&rsquo;s index or a reason to leave it out (src/helen/coverage.ts).
        </Notice>
      ) : null}
      <dl className="grid gap-3 p-4 text-sm sm:grid-cols-2">
        {coverage.left_out.map(group => (
          <div key={group.reason}>
            <dt className="font-semibold text-ink">
              Left out: {group.label} ({group.models.length})
            </dt>
            <dd className="text-muted">{group.models.join(", ")}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** Helen > Her index: what Helen reads (each source's records, pieces and embeddings), apart from her conversations. */
export default function HelenIndexPage() {
  return (
    <AdminShell section="helen" current="/helen/sources" crumbs={[{ label: "Helen", href: "/helen" }, { label: "Her index" }]}>
      <PageHeader title="Helen’s index" description="What Helen reads to answer: BitoCard’s records and guides, brought up to date every 10 minutes. Each admin sees only what their roles allow." />
      <div className="space-y-6">
        <IndexCard />
        <Coverage />
      </div>
    </AdminShell>
  );
}
