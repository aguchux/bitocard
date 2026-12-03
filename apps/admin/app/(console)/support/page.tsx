"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button, Card, DataTable, errorMessage, formatRelative, PageHeader, StatusBadge, Tabs, ticketCategoryLabels, ticketPriorityLabels, ticketStatusLabel } from "@bitocard/admin-ui";
import { AdminShell, AppLink } from "@bitocard/admin-ui/shell";
import { type AdminTicketSummary, type TicketQueue, type TicketStatus, ticketTeamLabels, useAdminTicketsQuery } from "@bitocard/api-client/admin";
import { usePrefetchQuery } from "@bitocard/api-client";

const filters = [
  { value: "open", label: "Needs an answer", status: "open", queue: "bitocard", assigned: undefined },
  { value: "mine", label: "Assigned to me", status: undefined, queue: "bitocard", assigned: "me" },
  { value: "pending", label: "Waiting for requester", status: "pending", queue: "bitocard", assigned: undefined },
  { value: "resolved", label: "Resolved", status: "resolved", queue: "bitocard", assigned: undefined },
  { value: "stores", label: "With stores", status: undefined, queue: "reseller", assigned: undefined },
] as const;
type Filter = (typeof filters)[number]["value"];

const requesterLabel = (row: AdminTicketSummary) =>
  row.source === "staff" ? (row.requester === "reseller" ? "Reseller, opened by BitoCard" : "Customer, opened by BitoCard") : row.requester === "reseller" ? "Reseller" : row.escalated_at ? "Customer, passed by the store" : "Customer";

/**
 * BitoCard's support queue: resellers' questions, customers' tickets their store passed on, and bitocard.com's own
 * customers. Oldest first, so nobody waits longest. A search looks through every ticket, newest first.
 */
export default function SupportTicketsPage() {
  const router = useRouter();
  // Opening a row draws at once: its page's code and data are fetched as the pointer reaches it.
  const prefetchDetail = usePrefetchQuery("adminTicket");
  const [filter, setFilter] = useState<Filter>("open");
  const [search, setSearch] = useState("");
  const onSearch = useCallback((words: string) => setSearch(words), []);
  const chosen = filters.find(item => item.value === filter)!;
  const query = useAdminTicketsQuery(
    search
      ? { q: search }
      : { queue: chosen.queue as TicketQueue, ...(chosen.status ? { status: chosen.status as TicketStatus } : {}), ...(chosen.assigned ? { assigned: chosen.assigned } : {}) },
  );

  return (
    <AdminShell section="support" current="/support" crumbs={[{ label: "Support" }, { label: "Tickets" }]}>
      <PageHeader
        title="Support tickets"
        description="Resellers’ questions, customers’ tickets stores passed to BitoCard, and bitocard.com’s customers. Answer, resolve, or send a customer’s ticket back to its store."
        actions={
          <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => router.push("/support/new")}>
            New ticket
          </Button>
        }
      />
      {search ? <p className="text-sm text-muted">Searching every ticket, open or resolved.</p> : <Tabs label="Show" value={filter} onChange={setFilter} items={filters.map(item => ({ value: item.value, label: item.label }))} />}
      <Card>
        <DataTable<AdminTicketSummary>
          caption="Support tickets"
          rows={query.isLoading ? undefined : query.data?.data}
          loading={query.isLoading}
          error={query.error ? errorMessage(query.error) : null}
          onRetry={query.refetch}
          onSearch={onSearch}
          searching={query.isFetching}
          searchPlaceholder="Reference, subject, name or email"
          rowKey={row => row.id}
          onRowClick={row => router.push(`/support/${row.id}`)}
          onRowIntent={row => { router.prefetch(`/support/${row.id}`); prefetchDetail(row.id); }}
          empty={filter === "open" ? "Nobody is waiting for an answer." : filter === "mine" ? "Nothing is assigned to you or your teams." : "No tickets."}
          columns={[
            {
              key: "ticket",
              header: "Ticket",
              cell: row => (
                <div className="min-w-0 space-y-0.5">
                  <AppLink href={`/support/${row.id}`} className="font-semibold text-brand-600 hover:underline">
                    {row.reference}
                  </AppLink>
                  <p className="break-words text-sm text-ink">{row.subject}</p>
                </div>
              ),
            },
            { key: "from", header: "From", cell: row => <span className="text-muted">{requesterLabel(row)}</span>, hideOnMobile: true },
            { key: "about", header: "About", cell: row => <span className="text-muted">{`${ticketCategoryLabels[row.category]}${row.priority !== "normal" ? ` · ${ticketPriorityLabels[row.priority]}` : ""}`}</span>, hideOnMobile: true },
            {
              key: "teams",
              header: "Teams",
              cell: row =>
                row.teams?.length ? (
                  <span className="flex flex-wrap gap-1">
                    {row.teams.map(team => (
                      <span key={team} className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">
                        {ticketTeamLabels[team]}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="text-subtle">—</span>
                ),
              hideOnMobile: true,
            },
            { key: "status", header: "Status", cell: row => <StatusBadge status={row.status} label={row.queue === "reseller" ? "With the store" : ticketStatusLabel(row.status, true)} /> },
            { key: "waiting", header: "Last message", cell: row => <span className="whitespace-nowrap text-muted">{formatRelative(row.last_message_at)}</span>, hideOnMobile: true },
          ]}
        />
      </Card>
    </AdminShell>
  );
}
