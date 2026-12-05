"use client";

import { Suspense, useCallback, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Card, DataTable, errorMessage, FilterSelect, formatDate, PageHeader, StatusBadge, Tabs } from "@bitocard/admin-ui";
import { AdminShell } from "@bitocard/admin-ui/shell";
import { type ResellerStatus, useCountriesQuery, useResellersQuery } from "@bitocard/api-client/admin";
import { usePrefetchQuery } from "@bitocard/api-client";

type Filter = "all" | ResellerStatus;

/** `?status=` and `?country=` open the list filtered (the dashboard's links). */
export default function ResellersPage() {
  return (
    <Suspense fallback={null}>
      <Resellers />
    </Suspense>
  );
}

const filters: Filter[] = ["all", "pending", "active", "suspended"];

function Resellers() {
  const router = useRouter();
  const params = useSearchParams();
  const askedStatus = params.get("status") as Filter | null;
  const askedCountry = params.get("country") ?? "";
  // Opening a row draws at once: its page's code and data are fetched as the pointer reaches it.
  const prefetchDetail = usePrefetchQuery("reseller");
  const [status, setStatus] = useState<Filter>(askedStatus && filters.includes(askedStatus) ? askedStatus : "all");
  const [country, setCountry] = useState(/^[A-Z]{2}$/.test(askedCountry) ? askedCountry : "");
  const [search, setSearch] = useState("");
  const onSearch = useCallback((words: string) => setSearch(words), []);
  const countries = useCountriesQuery();
  const { data, error, isLoading, isFetching, refetch } = useResellersQuery({ status: status === "all" ? undefined : status, country: country || undefined, q: search || undefined });

  return (
    <AdminShell section="resellers" current="/resellers" crumbs={[{ label: "Resellers", href: "/resellers" }, { label: "All resellers" }]}>
      <PageHeader title="Resellers" description="Businesses selling through BitoCard: their status and country." />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs
          label="Status"
          value={status}
          onChange={setStatus}
          items={[
            { value: "all", label: "All" },
            { value: "pending", label: "Pending" },
            { value: "active", label: "Active" },
            { value: "suspended", label: "Suspended" },
          ]}
        />
        <FilterSelect
          id="country"
          label="Country"
          value={country}
          onChange={setCountry}
          options={[{ value: "", label: "All markets" }, ...(countries.data?.data.map(item => ({ value: item.code, label: item.name })) ?? [])]}
        />
      </div>
      <Card>
        <DataTable
          caption="Resellers"
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onSearch={onSearch}
          searching={isFetching}
          searchPlaceholder="Business, owner, email or phone"
          rowKey={reseller => reseller.id}
          onRowClick={reseller => router.push(`/resellers/${reseller.id}`)}
          onRowIntent={reseller => { router.prefetch(`/resellers/${reseller.id}`); prefetchDetail(reseller.id); }}
          empty="No resellers match these filters."
          columns={[
            { key: "name", header: "Business", cell: reseller => <span className="font-semibold">{reseller.name}</span> },
            { key: "country", header: "Country", cell: reseller => reseller.country ?? "—" },
            { key: "status", header: "Status", cell: reseller => (
                <span className="inline-flex items-center gap-2">
                  <StatusBadge status={reseller.status} />
                  {reseller.test_account ? <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">Test account</span> : null}
                </span>
              ) },
            { key: "joined", header: "Joined", cell: reseller => <span className="text-muted">{formatDate(reseller.created_at)}</span>, hideOnMobile: true },
          ]}
        />
        {data && data.data.length >= 100 ? <p className="border-t border-line px-6 py-3 text-xs text-muted">Showing the newest 100. Search, or filter by status or country, to narrow the list.</p> : null}
      </Card>
    </AdminShell>
  );
}
