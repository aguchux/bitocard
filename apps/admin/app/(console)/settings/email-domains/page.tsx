"use client";

import { useState } from "react";
import { Ban, MailX, Plus, RefreshCw, ShieldCheck, Star } from "lucide-react";
import { ActionDialog, Badge, Button, Card, CardHeader, DataTable, Dialog, errorMessage, Field, formatDateTime, Input, Notice, PageHeader, StatCard, Tabs, Toggle, useDebouncedValue, type Column } from "@bitocard/admin-ui";
import { AdminShell, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  type EmailDomainAccount,
  type EmailDomainAccountStatus,
  type EmailDomainFilter,
  type EmailDomainRow,
  useAddEmailDomainMutation,
  useBulkEmailDomainsMutation,
  useEmailDomainAccountsQuery,
  useEmailDomainsQuery,
  useSpareEmailDomainAccountMutation,
  useRefreshEmailDomainsMutation,
  useRemoveEmailDomainMutation,
  useUpdateEmailDomainMutation,
} from "@bitocard/api-client/admin";

const pageSize = 50;

type View = "all" | "blocked" | "allowed" | "popular" | "admin";
const views: Record<View, Omit<EmailDomainFilter, "q" | "limit" | "offset">> = {
  all: {},
  blocked: { status: "blocked" },
  allowed: { status: "allowed" },
  popular: { popular: true },
  admin: { source: "admin" },
};

function AddDomainDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [add, state] = useAddEmailDomainMutation();
  const [domain, setDomain] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setDomain("");
    setNote("");
    setError(null);
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} title="Block a domain" description="Addresses on it, and on any of its subdomains, can no longer sign up or be added to an account. Accounts already using it are emailed and deleted 24 hours later.">
      <form
        className="space-y-4"
        onSubmit={async event => {
          event.preventDefault();
          setError(null);
          const result = await add({ domain: domain.trim(), blocked: true, ...(note.trim() ? { note: note.trim() } : {}) });
          if ("error" in result && result.error) setError(errorMessage(result.error));
          else close();
        }}
      >
        <Field htmlFor="email-domain" label="Domain" hint="For example tempinbox.example. An address such as name@tempinbox.example works too.">
          <Input id="email-domain" value={domain} onChange={event => setDomain(event.target.value)} placeholder="tempinbox.example" autoFocus required />
        </Field>
        <Field htmlFor="email-domain-note" label="Note (optional)" hint="Why it is blocked, for the team.">
          <Input id="email-domain-note" value={note} onChange={event => setNote(event.target.value)} maxLength={300} />
        </Field>
        {error ? <Notice tone="red">{error}</Notice> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={state.isLoading || domain.trim().length < 3}>
            {state.isLoading ? "Blocking…" : "Block domain"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const accountStatusLabels: Record<EmailDomainAccountStatus, string> = { waiting: "Waiting", kept: "Kept", closed: "Deleted", spared: "Spared", cleared: "Cleared" };

/**
 * Accounts already open on a domain that was blocked afterwards: each is emailed at once and deleted 24 hours later,
 * unless money or open orders keep it (checked again every hour) or an admin spares it.
 */
function BlockedAccounts({ editable }: { editable: boolean }) {
  const [status, setStatus] = useState<EmailDomainAccountStatus>("waiting");
  const accounts = useEmailDomainAccountsQuery(status);
  const [spare] = useSpareEmailDomainAccountMutation();
  const [problem, setProblem] = useState<string | null>(null);
  const counts = accounts.data?.counts;
  const columns: Array<Column<EmailDomainAccount>> = [
    {
      key: "who",
      header: "Account",
      cell: row => (
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink">{row.name ?? "Unknown"}</p>
          <p className="truncate text-xs text-slate-500">
            {[row.email, row.kind === "customer" ? (row.store ? `Customer of ${row.store}` : "Customer") : row.resellers.length ? `Seller HQ: ${row.resellers.map(item => item.name).join(", ")}` : "Seller HQ"].filter(Boolean).join(" · ")}
          </p>
        </div>
      ),
    },
    { key: "domain", header: "Domain", hideOnMobile: true, cell: row => row.domain },
    {
      key: "when",
      header: status === "closed" ? "Deleted" : "Deletes",
      hideOnMobile: true,
      cell: row => <span className="text-sm text-slate-600">{formatDateTime(row.closed_at ?? row.close_after)}</span>,
    },
    {
      key: "status",
      header: "Status",
      align: "right",
      cell: row => (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {row.kept_reasons.map(reason => (
            <Badge key={reason.code} tone="amber">
              {reason.label}
            </Badge>
          ))}
          <Badge tone={row.status === "closed" ? "red" : row.status === "waiting" ? "amber" : "grey"}>{accountStatusLabels[row.status]}</Badge>
          {editable && (row.status === "waiting" || row.status === "kept") ? (
            <Button
              variant="secondary"
              onClick={async () => {
                setProblem(null);
                const result = await spare(row.id);
                if ("error" in result && result.error) setProblem(errorMessage(result.error));
              }}
            >
              Spare
            </Button>
          ) : null}
        </div>
      ),
    },
  ];
  return (
    <Card>
      <CardHeader
        title="Accounts on blocked domains"
        description="Accounts made before their domain was blocked are emailed at once and deleted 24 hours later: personal details removed and signed out everywhere, orders and the ledger kept. A reseller who makes a permanent address primary keeps theirs. Money, open orders, trades or payouts keep an account until they are settled."
      />
      <div className="px-4 pb-3 sm:px-6">
        <Tabs
          label="Accounts"
          variant="pills"
          value={status}
          onChange={setStatus}
          items={[
            { value: "waiting", label: `Waiting${counts ? ` (${counts.waiting})` : ""}` },
            { value: "kept", label: `Kept${counts ? ` (${counts.kept})` : ""}` },
            { value: "closed", label: `Deleted${counts ? ` (${counts.closed})` : ""}` },
            { value: "spared", label: "Spared" },
          ]}
        />
      </div>
      {problem ? (
        <div className="px-4 pb-3 sm:px-6">
          <Notice tone="red">{problem}</Notice>
        </div>
      ) : null}
      <DataTable
        searchable={false}
        columns={columns}
        rows={accounts.data?.data}
        rowKey={row => row.id}
        loading={accounts.isLoading}
        error={accounts.error ? errorMessage(accounts.error) : null}
        onRetry={accounts.refetch}
        empty="No accounts here."
      />
    </Card>
  );
}

/**
 * Settings > Email domains: the library of throwaway and generated email domains (mailinator.com, yopmail.com,
 * dropmail.me…), from the public list of disposable domains (refreshed weekly) and added by hand. The best known are
 * blocked by default, every other domain allowed until operations block it; a blocked one cannot sign up for a reseller
 * or customer account, and accounts already on it are deleted 24 hours after a warning.
 */
export default function EmailDomainsPage() {
  const admin = useAdmin();
  const editable = can(admin, "operations");
  const [view, setView] = useState<View>("popular");
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim());
  const filters = JSON.stringify([view, q]);
  const [paging, setPaging] = useState({ filters, page: 0 });
  const page = paging.filters === filters ? paging.page : 0;
  const setPage = (next: number) => setPaging({ filters, page: next });
  const filter = { ...views[view], ...(q ? { q } : {}) };
  const domains = useEmailDomainsQuery({ ...filter, limit: pageSize, offset: page * pageSize });
  const data = domains.data;

  const [update] = useUpdateEmailDomainMutation();
  const [remove] = useRemoveEmailDomainMutation();
  const [bulk] = useBulkEmailDomainsMutation();
  const [refresh, refreshing] = useRefreshEmailDomainsMutation();
  const [saving, setSaving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [bulkAction, setBulkAction] = useState<boolean | null>(null);

  const setBlocked = async (row: EmailDomainRow, blocked: boolean) => {
    setSaving(row.domain);
    setProblem(null);
    const result = await update({ domain: row.domain, blocked });
    if ("error" in result && result.error) setProblem(errorMessage(result.error));
    setSaving(null);
  };

  const columns: Array<Column<EmailDomainRow>> = [
    {
      key: "domain",
      header: "Domain",
      cell: row => (
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink">{row.domain}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {row.popular ? <Badge tone="amber">Popular</Badge> : null}
            {row.source === "admin" ? <Badge tone="blue">Added by BitoCard</Badge> : null}
          </div>
        </div>
      ),
    },
    { key: "note", header: "Note", hideOnMobile: true, cell: row => <span className="text-sm text-slate-600">{row.note ?? "—"}</span> },
    {
      key: "since",
      header: "Blocked since",
      hideOnMobile: true,
      cell: row => <span className="text-sm text-slate-600">{row.blocked && row.blocked_at ? formatDateTime(row.blocked_at) : "—"}</span>,
    },
    {
      key: "blocked",
      header: "Blocked",
      align: "right",
      cell: row => (
        <div className="flex items-center justify-end gap-3">
          {editable && row.source === "admin" ? (
            <button
              type="button"
              className="text-xs font-semibold text-red-600 hover:underline"
              onClick={async () => {
                const result = await remove(row.domain);
                if ("error" in result && result.error) setProblem(errorMessage(result.error));
              }}
            >
              Remove
            </button>
          ) : null}
          <Badge tone={row.blocked ? "red" : "green"}>{row.blocked ? "Blocked" : "Allowed"}</Badge>
          <Toggle label={`Block ${row.domain}`} checked={row.blocked} disabled={!editable || saving === row.domain} onChange={blocked => setBlocked(row, blocked)} />
        </div>
      ),
    },
  ];

  const counts = data?.counts;
  const shownLabel = { all: "every domain", blocked: "every blocked domain", allowed: "every allowed domain", popular: "every popular domain", admin: "every domain added by BitoCard" }[view];

  return (
    <AdminShell section="settings" current="/settings/email-domains" crumbs={[{ label: "Settings", href: "/settings" }, { label: "Email domains" }]}>
      <PageHeader
        title="Email domains"
        description="Throwaway and generated email providers. The best known are blocked by default; every other domain is allowed until you block it. Addresses on a blocked domain (or its subdomains) cannot sign up or be added to an account, and accounts already using one are emailed and deleted 24 hours later."
        actions={
          editable ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={refreshing.isLoading}
                onClick={async () => {
                  setProblem(null);
                  const result = await refresh();
                  if ("error" in result && result.error) setProblem(errorMessage(result.error));
                  else if (result.data) setNotice(result.data.added ? `${result.data.added.toLocaleString()} new domains added from the list, allowed.` : "The library already has every domain on the list.");
                }}
              >
                <RefreshCw className={`size-4 ${refreshing.isLoading ? "animate-spin" : ""}`} aria-hidden />
                {refreshing.isLoading ? "Checking the list…" : "Update from the list"}
              </Button>
              <Button onClick={() => setAdding(true)}>
                <Plus className="size-4" aria-hidden />
                Block a domain
              </Button>
            </div>
          ) : null
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="In the library" value={counts ? counts.total.toLocaleString() : "—"} icon={<MailX className="size-5" aria-hidden />} />
        <StatCard label="Blocked" value={counts ? counts.blocked.toLocaleString() : "—"} icon={<Ban className="size-5" aria-hidden />} />
        <StatCard label="Allowed" value={counts ? counts.allowed.toLocaleString() : "—"} icon={<ShieldCheck className="size-5" aria-hidden />} />
        <StatCard label="Popular" value={counts ? counts.popular.toLocaleString() : "—"} icon={<Star className="size-5" aria-hidden />} />
      </div>

      {notice ? <Notice tone="green">{notice}</Notice> : null}
      {problem ? <Notice tone="red">{problem}</Notice> : null}

      <Card>
        <div className="flex flex-col gap-3 px-4 pt-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <Tabs
            label="Show"
            variant="pills"
            value={view}
            onChange={setView}
            items={[
              { value: "popular", label: "Popular" },
              { value: "blocked", label: "Blocked" },
              { value: "allowed", label: "Allowed" },
              { value: "admin", label: "Added by BitoCard" },
              { value: "all", label: "All" },
            ]}
          />
          {editable && data?.matched ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setBulkAction(true)}>
                Block all {data.matched.toLocaleString()}
              </Button>
              <Button variant="secondary" onClick={() => setBulkAction(false)}>
                Allow all {data.matched.toLocaleString()}
              </Button>
            </div>
          ) : null}
        </div>
        <div className="px-4 py-3 sm:px-6">
          <Input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search domains, or paste an address" aria-label="Search domains" />
        </div>
        <DataTable
          searchable={false}
          columns={columns}
          rows={data?.data}
          rowKey={row => row.domain}
          loading={domains.isLoading}
          error={domains.error ? errorMessage(domains.error) : null}
          onRetry={domains.refetch}
          empty={q ? "No domain matches that search." : "No domains here."}
        />
        {data && (page > 0 || data.has_more) ? (
          <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm sm:px-6">
            <span className="text-slate-500">
              {page * pageSize + 1}–{page * pageSize + data.data.length} of {data.matched.toLocaleString()}
            </span>
            <div className="flex gap-2">
              <Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button variant="secondary" disabled={!data.has_more} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      <BlockedAccounts editable={editable} />

      <AddDomainDialog open={adding} onClose={() => setAdding(false)} />
      <ActionDialog
        open={bulkAction !== null}
        onClose={() => setBulkAction(null)}
        requireReason={false}
        tone={bulkAction ? "danger" : "primary"}
        title={bulkAction ? "Block these domains?" : "Allow these domains?"}
        description={`This ${bulkAction ? "blocks" : "allows"} ${shownLabel}${q ? ` matching “${q}”` : ""}: ${data?.matched.toLocaleString() ?? 0} in all.${bulkAction ? " Addresses on them can no longer sign up, and accounts already using them are emailed and deleted 24 hours later." : ""}`}
        confirmLabel={bulkAction ? "Block them" : "Allow them"}
        onConfirm={async () => {
          const result = await bulk({ blocked: Boolean(bulkAction), ...(view === "all" && !q ? { all: true } : filter) }).unwrap();
          setNotice(`${result.changed.toLocaleString()} ${result.changed === 1 ? "domain" : "domains"} ${result.blocked ? "blocked" : "allowed"}.`);
        }}
      />
    </AdminShell>
  );
}
