"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { RotateCw } from "lucide-react";
import { Badge, Button, Card, DataTable, errorMessage, FilterSelect, formatDateTime, formatRelative, LoadMore, Notice, PageHeader } from "@bitocard/admin-ui";
import { type ApiRequestSummary, useApiRequestsInfiniteQuery } from "@bitocard/api-client/reseller";
import { EnvironmentPanel } from "@/components/environment";
import { ShqShell } from "@/components/shq-shell";
import { can, useReseller } from "@/components/reseller";
import { MethodTag, StatusCode } from "../developer-parts";

/** SHQ Developers > API logs: every sandbox call made with the account's API keys or the docs' Try it, newest first. */
export default function ApiLogsPage() {
  const { membership, mode } = useReseller();
  const router = useRouter();
  const allowed = can(membership, "admin", "developer");
  const [outcome, setOutcome] = useState<"" | "succeeded" | "failed">("");
  const [method, setMethod] = useState("");
  const linked = useSearchParams().get("q") ?? "";
  const [q, setQ] = useState(linked);
  const logs = useApiRequestsInfiniteQuery({ outcome: outcome || undefined, method: method || undefined, q: q || undefined }, { skip: !allowed });
  const rows = logs.data?.pages.flatMap(page => page.data);

  return (
    <ShqShell section="developers" current="/developers/logs" crumbs={[{ label: "Developers", href: "/developers" }, { label: "API logs" }]}>
      <EnvironmentPanel />
      <PageHeader
        title="API logs"
        description="Every call your systems make with a sandbox key (or the docs' Try it): what was sent, what came back, how long it took and why it failed. Kept for 30 days."
        actions={
          <Button variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => void logs.refetch()} loading={logs.isFetching && !logs.isFetchingNextPage}>
            Refresh
          </Button>
        }
      />
      {mode === "live" ? (
        <Notice tone="blue" title="Only sandbox calls are recorded">
          Live calls carry real customers&apos; details, so they are never kept here. These are your sandbox calls, whichever environment is open.
        </Notice>
      ) : null}
      {!allowed ? (
        <Notice tone="grey" title="Owners, admins and developers only">
          Your role cannot see the developer tools. Ask the account owner if you need access.
        </Notice>
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            <FilterSelect
              id="log-outcome"
              label="Outcome"
              value={outcome}
              onChange={value => setOutcome(value as typeof outcome)}
              options={[
                { value: "", label: "All calls" },
                { value: "succeeded", label: "Succeeded" },
                { value: "failed", label: "Failed" },
              ]}
            />
            <FilterSelect
              id="log-method"
              label="Method"
              value={method}
              onChange={setMethod}
              options={[{ value: "", label: "Any method" }, ...["GET", "POST", "PUT", "PATCH", "DELETE"].map(item => ({ value: item, label: item }))]}
            />
          </div>
          <Card>
            <DataTable<ApiRequestSummary>
              caption="API calls"
              rows={rows}
              loading={logs.isLoading}
              error={logs.error ? errorMessage(logs.error) : null}
              onRetry={logs.refetch}
              rowKey={row => row.id}
              onRowClick={row => router.push(`/developers/logs/${row.id}`)}
              onRowIntent={row => router.prefetch(`/developers/logs/${row.id}`)}
              onSearch={setQ}
              initialSearch={linked}
              searchPlaceholder="Path, request ID, idempotency key, object ID or error"
              empty="No sandbox calls yet. Create a sandbox key in Developers > API keys and call the API: each call appears here."
              columns={[
                { key: "status", header: "Status", cell: row => <StatusCode status={row.status} /> },
                {
                  key: "call",
                  header: "Call",
                  cell: row => (
                    <span className="flex min-w-0 items-center gap-2">
                      <MethodTag method={row.method} />
                      <span className="block max-w-[14rem] truncate font-mono text-xs text-ink sm:max-w-md" title={row.path}>
                        {row.path}
                      </span>
                      {row.replayed ? <Badge tone="grey">Replayed</Badge> : null}
                    </span>
                  ),
                },
                {
                  key: "result",
                  header: "Result",
                  cell: row => (row.error ? <span className="font-mono text-xs text-red-700">{row.error.code}</span> : <span className="text-xs text-muted">{row.object_type ?? "OK"}</span>),
                },
                { key: "time", header: "Took", align: "right", hideOnMobile: true, cell: row => <span className="tabular-nums text-xs">{`${row.duration_ms} ms`}</span> },
                { key: "when", header: "When", cell: row => <span title={formatDateTime(row.created_at)}>{formatRelative(row.created_at)}</span> },
              ]}
            />
            <LoadMore hasMore={logs.hasNextPage} loading={logs.isFetchingNextPage} onClick={() => void logs.fetchNextPage()} />
          </Card>
        </>
      )}
    </ShqShell>
  );
}
