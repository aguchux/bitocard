"use client";

import { RefreshCw } from "lucide-react";
import { Button, Card, CardHeader, DataTable, Notice, PageHeader, errorMessage, formatRelative } from "@bitocard/admin-ui";
import { AdminShell, can, useAdmin } from "@bitocard/admin-ui/shell";
import { type HelenIndexSource, useHelenIndexQuery, useRunHelenIndexMutation } from "@bitocard/api-client/admin";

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

/** Support > Helen’s index: what Helen reads (each source's records, pieces and embeddings), apart from her conversations. */
export default function HelenIndexPage() {
  return (
    <AdminShell section="support" current="/support/helen-index" crumbs={[{ label: "Support", href: "/support" }, { label: "Helen’s index" }]}>
      <PageHeader title="Helen’s index" description="What Helen reads to answer: BitoCard’s records and guides, brought up to date every 10 minutes. Each admin sees only what their roles allow." />
      <IndexCard />
    </AdminShell>
  );
}
