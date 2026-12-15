"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, Card, CardHeader, errorMessage, formatRelative, Notice, Skeleton, StatusBadge } from "@bitocard/admin-ui";
import { AppLink } from "@bitocard/admin-ui/shell";
import { type CatalogueRun, type CatalogueRunStep, useCatalogueRunQuery, useCatalogueRunsQuery, useRunCatalogueSyncMutation } from "@bitocard/api-client/admin";

const stepTone: Record<CatalogueRunStep["status"], string> = {
  done: "Synced",
  failed: "Failed",
  skipped: "Skipped",
  pending: "Waiting",
  running: "Syncing",
  waiting: "Syncing in chunks",
};

const count = (value: number) => value.toLocaleString("en-GB");

/** One product count, linking to the products it counts. */
function Tally({ label, value, href, warn }: { label: string; value: number; href: string; warn?: boolean }) {
  return (
    <AppLink href={href} className={`rounded-2xl border p-3 hover:border-pink-300 ${warn && value ? "border-amber-300 bg-amber-50" : "border-line"}`}>
      <span className="block text-2xl font-semibold text-ink">{count(value)}</span>
      <span className="text-xs text-muted">{label}</span>
    </AppLink>
  );
}

function RunSteps({ run }: { run: CatalogueRun }) {
  return (
    <ul className="divide-y divide-line rounded-2xl border border-line" aria-label="Suppliers in this sync">
      {run.steps.map(step => (
        <li key={step.supplier} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-sm">
          <div className="min-w-0">
            <span className="font-medium text-ink">{step.supplier}</span>
            {step.status === "done" && step.result ? (
              <p className="text-xs text-muted">
                {`${count(step.result.products_created ?? 0)} new, ${count(step.result.offers_updated ?? 0)} updated, ${count(step.result.offers_withdrawn ?? 0)} withdrawn`}
              </p>
            ) : null}
            {step.error ? <p className={`text-xs ${step.status === "failed" ? "text-red-700" : "text-muted"}`}>{step.error}</p> : null}
          </div>
          <StatusBadge status={step.status === "done" ? "completed" : step.status === "failed" ? "failed" : step.status === "skipped" ? "disabled" : "processing"} label={stepTone[step.status]} />
        </li>
      ))}
    </ul>
  );
}

/** Products that changed in the latest run (the API keeps at most 200 of each). */
function RunChanges({ id }: { id: string }) {
  const { data } = useCatalogueRunQuery(id);
  const changes = data?.changes;
  if (!changes) return null;
  const groups = [
    { title: "No longer offered by any supplier", items: changes.went_off },
    { title: "Offered again", items: changes.came_back },
    { title: "New and not listed", items: changes.new_unlisted },
  ].filter(group => group.items.length);
  if (!groups.length) return <p className="text-sm text-muted">No product changed supply in this sync.</p>;
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {groups.map(group => (
        <section key={group.title} className="space-y-1">
          <h4 className="text-sm font-semibold text-ink">{group.title}</h4>
          <ul className="max-h-48 space-y-1 overflow-y-auto text-xs text-muted">
            {group.items.map(item => (
              <li key={item.id}>
                {item.name}
                {item.listed ? <span className="ml-1 font-medium text-pink-700">listed</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * The nightly catalogue sync (04:30 UTC): every enabled supplier synced, then what changed for listings. Operations can
 * run it now. Listings are never changed by it: the counts link to the products to list or unlist.
 */
export function CatalogueRunsCard({ operator }: { operator: boolean }) {
  const [polling, setPolling] = useState(false);
  const { data, error, isLoading } = useCatalogueRunsQuery({ limit: 10 }, { pollingInterval: polling ? 5_000 : 0, skipPollingIfUnfocused: true });
  const [runNow, runState] = useRunCatalogueSyncMutation();
  const latest = data?.data[0];
  const running = latest ? latest.status !== "done" : false;
  if (running !== polling) setPolling(running);
  const summary = latest?.summary;
  return (
    <Card>
      <CardHeader
        title="Nightly sync"
        description="Every enabled supplier’s catalogue is synced each night at 04:30 UTC, so prices, values and availability stay current. Listings are never changed by it."
        actions={
          operator ? (
            <Button size="sm" variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} loading={runState.isLoading} disabled={running} onClick={() => void runNow()}>
              {running ? "Syncing…" : "Run now"}
            </Button>
          ) : null
        }
      />
      <div className="space-y-4 p-5 sm:p-6">
        {runState.error ? <Notice tone="red">{errorMessage(runState.error)}</Notice> : null}
        {error && !data ? <Notice tone="red">{errorMessage(error)}</Notice> : null}
        {isLoading ? <Skeleton className="h-32 w-full" /> : null}
        {data && !latest ? <p className="text-sm text-muted">No sync has run yet. The first runs tonight, or now with Run now.</p> : null}
        {latest ? (
          <>
            <p className="text-sm text-muted">
              {`${latest.trigger === "nightly" ? "Nightly sync" : "Run by an admin"}, started ${formatRelative(latest.started_at)}`}
              {latest.finished_at ? `, finished ${formatRelative(latest.finished_at)}` : ", still running"}
              {`: ${count(latest.suppliers.done)} synced, ${count(latest.suppliers.failed)} failed, ${count(latest.suppliers.skipped)} skipped of ${count(latest.suppliers.total)}.`}
            </p>
            {latest.suppliers.failed ? <Notice tone="amber">Some suppliers could not be synced. Their last offers stay in use; the reason is beside each one and on its card below.</Notice> : null}
            {summary ? (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Tally label="Listed, offered" value={summary.listed_supplied} href="/catalog?listed=true&supplied=true" />
                <Tally label="Listed, no supplier offers it" value={summary.listed_unsupplied} href="/catalog?listed=true&supplied=false" warn />
                <Tally label="Offered, not listed" value={summary.unlisted_supplied} href="/catalog?listed=false&supplied=true" />
                <Tally label="Not listed, not offered" value={summary.unlisted_unsupplied} href="/catalog?listed=false&supplied=false" />
              </div>
            ) : null}
            {summary ? (
              <p className="text-xs text-muted">
                {`This sync: ${count(summary.went_off)} stopped being offered (${count(summary.listed_went_off)} listed), ${count(summary.came_back)} offered again, ${count(summary.new_unlisted)} new and not listed.`}
              </p>
            ) : null}
            <RunSteps run={latest} />
            {latest.status === "done" ? <RunChanges id={latest.id} /> : null}
            {data && data.data.length > 1 ? (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted">Earlier syncs</summary>
                <ul className="mt-2 space-y-1 text-xs text-muted">
                  {data.data.slice(1).map(run => (
                    <li key={run.id}>
                      {`${formatRelative(run.started_at)} (${run.trigger}): ${count(run.suppliers.done)} synced, ${count(run.suppliers.failed)} failed, ${count(run.suppliers.skipped)} skipped`}
                      {run.summary ? `; ${count(run.summary.listed_went_off)} listed stopped being offered, ${count(run.summary.new_unlisted)} new` : ""}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : null}
      </div>
    </Card>
  );
}
