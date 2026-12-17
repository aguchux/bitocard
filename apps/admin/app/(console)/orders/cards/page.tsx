"use client";

import { Suspense, useId, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowDownToLine, CreditCard, Landmark, Pencil, Plus, RefreshCw, Scale, Wallet } from "lucide-react";
import {
  ActionDialog,
  Badge,
  Bars,
  Button,
  Card,
  CardHeader,
  DataTable,
  DateRangePicker,
  defaultDateRange,
  Dialog,
  errorMessage,
  Field,
  FilterSelect,
  formatDateTime,
  formatRelative,
  Input,
  LineChart,
  Notice,
  PageHeader,
  SearchBox,
  Select,
  StatCard,
  Tabs,
  Toggle,
  useDebounced,
  type DateRange,
} from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import { usePrefetchQuery } from "@bitocard/api-client";
import {
  type AdminCardListArgs,
  type AdminCardProgram,
  type AdminCardProgramInput,
  downloadCardReport,
  useAddCardFloatMutation,
  useAdminCardholdersQuery,
  useAdminCardsQuery,
  useCardOverviewQuery,
  useCardProgramsQuery,
  useReconcileCardsMutation,
  useSaveCardProgramMutation,
} from "@bitocard/api-client/admin";
import { CardIssuerKeyCard } from "@/components/card-issuer-key";
import { CardState, centsToDollars, dollarsToCents, issuerName } from "@/components/cards";
import { usd } from "@/components/tremendous";

type Mode = "live" | "test";

const views = [
  { value: "all", label: "All" },
  { value: "attention", label: "Needs action" },
  { value: "active", label: "Active" },
  { value: "frozen", label: "Frozen" },
  { value: "terminated", label: "Closed" },
] as const;
type View = (typeof views)[number]["value"];

const pageSize = 50;

/**
 * Orders > Virtual cards: every prepaid US dollar card BitoCard has issued, its holder and story, the float held with each
 * issuer, the daily reconciliation, the card programmes per market and the period's figures. Never a card number: the
 * issuer shows those to the holder only.
 */
export default function CardsPage() {
  return (
    <Suspense fallback={null}>
      <Cards />
    </Suspense>
  );
}

function Cards() {
  const params = useSearchParams();
  const router = useRouter();
  const admin = useAdmin();
  const [mode, setMode] = useState<Mode>(params.get("mode") === "test" ? "test" : "live");
  const [days, setDays] = useState(Number(params.get("days")) || 30);
  const askedView = params.get("view");
  const [view, setView] = useState<View>(views.some(item => item.value === askedView) ? (askedView as View) : "all");
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 300);
  const [page, setPage] = useState(0);
  const [dialog, setDialog] = useState<"report" | "float" | null>(null);
  const [floatIssuer, setFloatIssuer] = useState("sandbox");
  const [floatAmount, setFloatAmount] = useState("");
  const [program, setProgram] = useState<AdminCardProgram | "new" | null>(null);
  const overview = useCardOverviewQuery({ mode, days });
  const list = useAdminCardsQuery({ mode, status: view as AdminCardListArgs["status"], ...(q ? { q } : {}), limit: pageSize, offset: page * pageSize });
  const holders = useAdminCardholdersQuery({ mode, limit: 20 });
  const programs = useCardProgramsQuery({ mode });
  const [addFloat] = useAddCardFloatMutation();
  const [reconcile, reconciling] = useReconcileCardsMutation();
  const prefetch = usePrefetchQuery("adminCard");
  const filterId = useId();
  const data = overview.data;
  const attention = data?.attention;
  const needsAction = attention ? attention.unclear_movements + attention.stuck + attention.reconciliation_mismatches + attention.disputes_to_file : 0;

  const resetPage = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setPage(0);
  };

  return (
    <AdminShell section="orders" current="/orders/cards" crumbs={[{ label: "Orders", href: "/orders" }, { label: "Virtual cards" }]}>
      <PageHeader
        title="Virtual cards"
        description="Prepaid US dollar cards issued to bitocard.com's and resellers' store customers through a licensed issuer. Card numbers are shown by the issuer to the holder only; BitoCard keeps the last four digits."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => overview.refetch()} loading={overview.isFetching}>
              <RefreshCw className="size-4" aria-hidden /> Refresh
            </Button>
            <Button variant="secondary" onClick={() => setDialog("report")}>
              <ArrowDownToLine className="size-4" aria-hidden /> Report
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect id={`${filterId}-mode`} label="Mode" value={mode} onChange={value => resetPage(setMode)(value as Mode)} options={[{ value: "live", label: "Live" }, { value: "test", label: "Sandbox" }]} />
        <FilterSelect
          id={`${filterId}-days`}
          label="Period"
          value={String(days)}
          onChange={value => setDays(Number(value))}
          options={[7, 30, 90, 365].map(value => ({ value: String(value), label: value === 365 ? "12 months" : `${value} days` }))}
        />
      </div>

      {overview.error && !data ? <Notice tone="red">{errorMessage(overview.error)}</Notice> : null}
      {data?.floats.some(item => item.below_floor) ? (
        <Notice tone="red">
          {`The float with ${data.floats
            .filter(item => item.below_floor)
            .map(item => issuerName(item.issuer))
            .join(", ")} is below its floor: new loads are paused until finance sends money and records it here.`}
        </Notice>
      ) : null}
      {attention?.disputes_to_file ? <Notice tone="amber">{`${attention.disputes_to_file} card disputes could not be filed with the card partner yet. Open the card to file each again or decide it.`}</Notice> : null}
      {attention?.unclear_movements ? <Notice tone="amber">{`${attention.unclear_movements} loads or unloads have no clear answer from the issuer. Open the card and check each with the issuer.`}</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Open cards"
          tone="blue"
          icon={<CreditCard />}
          loading={overview.isLoading}
          value={data ? String(data.cards.active + data.cards.frozen) : "—"}
          footer={<p className="text-xs text-muted">{data ? `${data.cards.frozen} frozen · ${data.period.created} made in ${days} days · ${data.cardholders.approved} cardholders` : null}</p>}
        />
        <StatCard
          label={`Loaded, ${days} days`}
          tone="green"
          icon={<Wallet />}
          loading={overview.isLoading}
          value={data ? usd(data.period.funded) : "—"}
          footer={<p className="text-xs text-muted">{data ? `${data.period.loads} loads · ${usd(data.period.unloaded)} moved back · ${usd(data.period.returned_on_close)} returned on closing` : null}</p>}
        />
        <StatCard
          label={`Spent, ${days} days`}
          tone="pink"
          icon={<Scale />}
          loading={overview.isLoading}
          value={data ? usd(data.period.spent) : "—"}
          footer={<p className="text-xs text-muted">{data ? `${usd(data.period.refunds)} refunded · ${data.period.declines} declined (${Math.round(data.period.decline_rate * 100)}%)` : null}</p>}
        />
        <StatCard
          label="Needs action"
          tone="amber"
          icon={<AlertTriangle />}
          loading={overview.isLoading}
          value={data ? String(needsAction) : "—"}
          footer={
            attention ? (
              <button type="button" className="text-xs font-semibold text-pink-600 hover:underline" onClick={() => resetPage(setView)("attention")}>
                {`${attention.unclear_movements} unclear · ${attention.stuck} stuck · ${attention.reconciliation_mismatches} mismatches · ${attention.frozen_by_bitocard} frozen by BitoCard · ${attention.disputes_to_file + attention.disputes_with_issuer} disputes`}
              </button>
            ) : null
          }
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Each day" description="Money loaded and spent (US$), and cards made and declines." />
          <div className="p-5 sm:p-6">
            {data ? (
              <LineChart
                label="Virtual cards each day"
                labels={data.daily.map(day => day.day.slice(5))}
                series={[
                  { name: "Loaded (US$)", color: "#0f2a5f", values: data.daily.map(day => day.funded), format: usd },
                  { name: "Spent (US$)", color: "#ec4899", values: data.daily.map(day => day.spent), format: usd },
                  { name: "Cards made", color: "#10b981", values: data.daily.map(day => day.created), format: value => String(value), axis: "right" },
                  { name: "Declines", color: "#94a3b8", values: data.daily.map(day => day.declines), format: value => String(value), axis: "right" },
                ]}
              />
            ) : (
              <div className="h-60" />
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Earnings" description={`Fees charged to holders, less resellers' markup and the issuer's costs, ${days} days.`} />
          <div className="space-y-5 p-5 sm:p-6">
            <Bars
              empty="Nothing earned in this period."
              items={
                data
                  ? [
                      { label: "Fees earned", value: data.period.fees_earned, display: usd(data.period.fees_earned) },
                      { label: "of which funding fees", value: data.period.funding_fees, display: usd(data.period.funding_fees) },
                      { label: "Resellers' markup paid", value: data.period.resellers_markup ?? 0, display: usd(data.period.resellers_markup ?? 0) },
                      { label: "Issuer costs", value: data.period.issuer_costs, display: usd(data.period.issuer_costs) },
                    ].filter(item => item.value > 0)
                  : []
              }
            />
            {data ? <p className="text-sm font-semibold">{`Margin ${usd(data.period.margin)}`}</p> : null}
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-subtle">Where cards are</p>
              <Bars
                empty="No cards yet."
                items={
                  data
                    ? [
                        { label: "bitocard.com", value: data.channels.bitocard },
                        { label: "Resellers' stores", value: data.channels.stores },
                        ...data.markets.map(item => ({ label: item.country, value: item.cards })),
                      ].filter(item => item.value > 0)
                    : []
                }
              />
            </div>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Float with each issuer"
          description="Money BitoCard has sent each issuer (US$): what sits on cards and what is still BitoCard's. Real issuers pause new loads below their floor."
          actions={
            <div className="flex flex-wrap gap-2">
              {can(admin, "finance", "operations") ? (
                <Button size="sm" variant="secondary" loading={reconciling.isLoading} onClick={() => reconcile()}>
                  <Scale className="size-4" aria-hidden /> Run reconciliation
                </Button>
              ) : null}
              {can(admin, "finance") ? (
                <Button size="sm" onClick={() => setDialog("float")}>
                  <Landmark className="size-4" aria-hidden /> Record money sent
                </Button>
              ) : null}
            </div>
          }
        />
        {reconciling.error ? <Notice tone="red">{errorMessage(reconciling.error)}</Notice> : null}
        <DataTable
          searchable={false}
          caption="Float per issuer"
          rows={data?.floats}
          loading={overview.isLoading}
          rowKey={row => row.issuer}
          empty="No float yet. Record the money sent to an issuer to start."
          columns={[
            { key: "issuer", header: "Issuer", cell: row => <span className="font-semibold">{issuerName(row.issuer)}</span> },
            { key: "float", header: "Float", cell: row => usd(row.float) },
            { key: "cards", header: "On cards", hideOnMobile: true, cell: row => usd(row.on_cards) },
            { key: "company", header: "BitoCard's", hideOnMobile: true, cell: row => usd(row.company) },
            { key: "floor", header: "Floor", hideOnMobile: true, cell: row => (row.floor === null ? "None" : usd(row.floor)) },
            {
              key: "check",
              header: "Last reconciliation",
              cell: row => {
                const last = row.reconciliations[0];
                if (!last) return <span className="text-sm text-muted">Not run</span>;
                return (
                  <div className="space-y-0.5 text-sm">
                    <Badge tone={last.mismatches.length ? "red" : "green"}>{last.mismatches.length ? `${last.mismatches.length} mismatches` : "Matched"}</Badge>
                    <p className="text-xs text-muted">{`${last.day} · ${last.cards_checked} cards`}</p>
                    {last.mismatches.slice(0, 3).map((item, index) => (
                      <p key={index} className="text-xs text-red-700">
                        {item.kind.replace(/_/g, " ")}
                      </p>
                    ))}
                  </div>
                );
              },
            },
            { key: "state", header: "", align: "right", cell: row => (row.below_floor ? <Badge tone="red">Below floor</Badge> : null) },
          ]}
        />
      </Card>

      <CardIssuerKeyCard />

      <Card>
        <CardHeader title="Cards" description="Newest first. Open one for its story, to check it with the issuer, or to freeze or close it." />
        <div className="flex flex-col gap-3 px-5 pt-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <Tabs label="Show" value={view} onChange={resetPage(setView)} items={views.map(item => ({ value: item.value, label: item.label }))} />
          <SearchBox label="Search cards" placeholder="Last four, reference, name or email" value={search} onChange={resetPage(setSearch)} />
        </div>
        {list.error && !list.data ? <Notice tone="red">{errorMessage(list.error)}</Notice> : null}
        <DataTable
          searchable={false}
          caption="Virtual cards"
          rows={list.data?.data}
          loading={list.isLoading}
          rowKey={row => row.id}
          onRowClick={row => router.push(`/orders/cards/${row.id}`)}
          onRowIntent={row => {
            prefetch(row.id);
            router.prefetch(`/orders/cards/${row.id}`);
          }}
          empty={view === "attention" ? "Nothing needs action." : "No cards."}
          columns={[
            {
              key: "card",
              header: "Card",
              cell: row => (
                <div className="space-y-0.5">
                  <AppLink href={`/orders/cards/${row.id}`} className="font-semibold hover:underline">
                    {`${row.brand === "mastercard" ? "Mastercard" : "Visa"} •••• ${row.last4 ?? "----"}`}
                  </AppLink>
                  <p className="font-mono text-xs text-muted">{row.reference}</p>
                </div>
              ),
            },
            {
              key: "holder",
              header: "Holder",
              cell: row => (
                <div className="space-y-0.5 text-sm">
                  {row.holder.customer ? (
                    <AppLink href={`/storefront/customers/${row.holder.customer.id}`} className="font-semibold hover:underline">
                      {row.holder.customer.name}
                    </AppLink>
                  ) : (
                    <span className="font-semibold">{row.holder.customer_reference ?? "API customer"}</span>
                  )}
                  <p className="text-xs text-muted">{row.store ? row.store.name : row.reseller.name}</p>
                </div>
              ),
            },
            { key: "balance", header: "Balance", cell: row => `${usd(row.balance)}${row.loading ? ` (+${usd(row.loading)} loading)` : ""}` },
            { key: "state", header: "State", cell: row => <CardState card={row} /> },
            { key: "when", header: "Made", hideOnMobile: true, cell: row => <span className="text-sm text-muted">{formatRelative(row.created_at)}</span> },
          ]}
        />
        <div className="flex items-center justify-between px-5 pb-5 sm:px-6">
          <p className="text-sm text-muted">{list.data ? `${list.data.total} cards · page ${page + 1}` : null}</p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}>
              Newer
            </Button>
            <Button size="sm" variant="secondary" disabled={!list.data?.has_more} onClick={() => setPage(value => value + 1)}>
              Older
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Cardholders" description="Enrolled with the issuer; their details are passed on, never kept by BitoCard." />
          <DataTable
            caption="Cardholders"
            rows={holders.data?.data}
            loading={holders.isLoading}
            rowKey={row => row.id}
            empty="Nobody has enrolled yet."
            columns={[
              {
                key: "who",
                header: "Who",
                cell: row =>
                  row.customer ? (
                    <div className="space-y-0.5 text-sm">
                      <AppLink href={`/storefront/customers/${row.customer.id}`} className="font-semibold hover:underline">
                        {row.customer.name}
                      </AppLink>
                      <p className="text-xs text-muted">{row.customer.email}</p>
                    </div>
                  ) : (
                    <span className="text-sm">{row.customer_reference ?? "—"}</span>
                  ),
              },
              { key: "issuer", header: "Issuer", hideOnMobile: true, cell: row => issuerName(row.issuer) },
              { key: "cards", header: "Cards", cell: row => String(row.cards) },
              { key: "status", header: "Status", cell: row => <Badge tone={row.status === "approved" ? "green" : row.status === "pending" ? "amber" : "red"}>{row.status}</Badge> },
            ]}
          />
        </Card>
        <Card>
          <CardHeader
            title="Card programmes"
            description={mode === "test" ? "What each market offers in the sandbox. Without one, the sandbox issuer's defaults apply." : "What each market offers live, through which issuer and at what price. A market without one offers no cards."}
            actions={
              can(admin, "finance") ? (
                <Button size="sm" variant="secondary" onClick={() => setProgram("new")}>
                  <Plus className="size-4" aria-hidden /> Add programme
                </Button>
              ) : null
            }
          />
          <DataTable
            searchable={false}
            caption="Card programmes"
            rows={programs.data?.data}
            loading={programs.isLoading}
            rowKey={row => `${row.issuer}:${row.country}`}
            empty="No programmes in this mode."
            columns={[
              { key: "market", header: "Market", cell: row => <span className="font-semibold">{`${row.country} · ${issuerName(row.issuer)}`}</span> },
              { key: "fees", header: "Fees", cell: row => <span className="text-sm">{`${usd(row.fees.creation)} to make · ${(row.fees.funding_bps / 100).toFixed(2)}% to load (min ${usd(row.fees.funding_min)})`}</span> },
              { key: "state", header: "", cell: row => <Badge tone={row.enabled ? "green" : "grey"}>{row.enabled ? "On" : "Off"}</Badge> },
              {
                key: "edit",
                header: "",
                align: "right",
                cell: row =>
                  can(admin, "finance") ? (
                    <Button size="sm" variant="ghost" onClick={() => setProgram(row)} aria-label={`Edit ${row.country} programme`}>
                      <Pencil className="size-4" aria-hidden />
                    </Button>
                  ) : null,
              },
            ]}
          />
        </Card>
      </div>

      {dialog === "report" ? <ReportDialog mode={mode} onClose={() => setDialog(null)} /> : null}
      <ActionDialog
        open={dialog === "float"}
        onClose={() => setDialog(null)}
        title="Record money sent to an issuer"
        description="Only once the money has left BitoCard's account. It is added to the issuer's float and the reason is kept in the activity log."
        confirmLabel="Record it"
        onConfirm={async reason => {
          const amount = dollarsToCents(floatAmount);
          if (!amount) throw new Error("Enter the amount sent, in US dollars.");
          await addFloat({ mode, issuer: floatIssuer, amount, reason }).unwrap();
          setFloatAmount("");
        }}
      >
        <Field label="Issuer" htmlFor={`${filterId}-issuer`}>
          <Select id={`${filterId}-issuer`} value={floatIssuer} onChange={event => setFloatIssuer(event.target.value)}>
            <option value="sandbox">BitoCard sandbox</option>
            <option value="bitnob">Bitnob</option>
            <option value="bitnob_sandbox">Bitnob sandbox</option>
            <option value="kora">Kora</option>
            <option value="kora_sandbox">Kora sandbox</option>
          </Select>
        </Field>
        <Field label="Amount sent (US$)" htmlFor={`${filterId}-amount`}>
          <Input id={`${filterId}-amount`} inputMode="decimal" value={floatAmount} onChange={event => setFloatAmount(event.target.value)} placeholder="5000.00" />
        </Field>
      </ActionDialog>
      {program ? <ProgramDialog program={program === "new" ? null : program} defaults={programs.data?.defaults} mode={mode} onClose={() => setProgram(null)} /> : null}
      <p className="flex items-center gap-2 text-xs text-muted">
        <CreditCard className="size-4" aria-hidden />
        {`Card details are revealed by the issuer to the holder only. Updated ${data ? formatDateTime(data.to) : "—"}.`}
      </p>
    </AdminShell>
  );
}

const programFields = [
  { key: "creation", label: "Fee to make a card (US$)", from: (p: AdminCardProgram) => p.fees.creation, field: "creation_fee_cents" },
  { key: "funding_min", label: "Least load fee (US$)", from: (p: AdminCardProgram) => p.fees.funding_min, field: "funding_fee_min_cents" },
  { key: "monthly", label: "Monthly fee (US$)", from: (p: AdminCardProgram) => p.fees.monthly, field: "monthly_fee_cents" },
  { key: "unload", label: "Fee to move money back (US$)", from: (p: AdminCardProgram) => p.fees.unload, field: "unload_fee_cents" },
  { key: "min_load", label: "Least load (US$)", from: (p: AdminCardProgram) => p.min_load, field: "min_load_cents" },
  { key: "max_balance", label: "Most on a card (US$)", from: (p: AdminCardProgram) => p.max_balance, field: "max_balance_cents" },
  { key: "daily", label: "Most loaded a day (US$)", from: (p: AdminCardProgram) => p.daily_load, field: "daily_load_cents" },
  { key: "monthly_load", label: "Most loaded a month (US$)", from: (p: AdminCardProgram) => p.monthly_load, field: "monthly_load_cents" },
  { key: "new_daily", label: "New holders: most loaded a day (US$)", from: (p: AdminCardProgram) => p.new_holders.daily_load, field: "new_holder_daily_load_cents" },
  { key: "new_balance", label: "New holders: most on a card (US$)", from: (p: AdminCardProgram) => p.new_holders.max_balance, field: "new_holder_max_balance_cents" },
] as const;

/** Finance sets a market's card programme: its issuer, whether it is on, its fees and limits (after step-up). */
function ProgramDialog({ program, defaults, mode, onClose }: { program: AdminCardProgram | null; defaults?: AdminCardProgram; mode: Mode; onClose: () => void }) {
  const base = program ?? defaults;
  const id = useId();
  const [save, saving] = useSaveCardProgramMutation();
  const [country, setCountry] = useState(program?.country ?? "");
  const [issuer, setIssuer] = useState(program?.issuer ?? (mode === "test" ? "sandbox" : "bitnob"));
  const [enabled, setEnabled] = useState(program?.enabled ?? false);
  const [brand, setBrand] = useState<"visa" | "mastercard">(base?.brand === "mastercard" ? "mastercard" : "visa");
  const [fundingPercent, setFundingPercent] = useState(base ? (base.fees.funding_bps / 100).toFixed(2) : "1.50");
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(programFields.map(item => [item.key, base ? centsToDollars(item.from(base)) : ""])));
  const [loadsADay, setLoadsADay] = useState(String(base?.holder_daily_loads ?? 5));
  const [blocked, setBlocked] = useState((base?.blocked_mccs ?? []).join(", "));
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async () => {
    setProblem(null);
    if (!/^[A-Za-z]{2}$/.test(country)) return setProblem("Give the market's two-letter code.");
    const loads = Number(loadsADay);
    if (!Number.isInteger(loads) || loads < 1 || loads > 50) return setProblem("Loads a day is a whole number from 1 to 50.");
    const codes = blocked.split(/[\s,]+/).filter(Boolean);
    if (codes.some(code => !/^\d{4}$/.test(code))) return setProblem("Blocked merchant categories are four-digit codes, separated by commas.");
    const body: AdminCardProgramInput = { enabled, brand, holder_daily_loads: loads, blocked_mccs: codes };
    const percent = Number(fundingPercent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 20) return setProblem("The load fee is a percentage from 0 to 20.");
    body.funding_fee_bps = Math.round(percent * 100);
    for (const item of programFields) {
      const cents = dollarsToCents(values[item.key] ?? "");
      if (cents === null) return setProblem(`${item.label}: enter an amount in US dollars.`);
      (body as Record<string, unknown>)[item.field] = cents;
    }
    try {
      await save({ issuer, country: country.toUpperCase(), mode, body }).unwrap();
      onClose();
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={program ? `${program.country} card programme` : "Add a card programme"}
      description={`${mode === "test" ? "Sandbox" : "Live"}. Changes apply to new cards and loads at once.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving.isLoading}>
            Save programme
          </Button>
        </>
      }
    >
      {problem ? <Notice tone="red">{problem}</Notice> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Market" htmlFor={`${id}-country`}>
          <Input id={`${id}-country`} value={country} disabled={Boolean(program)} maxLength={2} onChange={event => setCountry(event.target.value.toUpperCase())} placeholder="NG" />
        </Field>
        <Field label="Issuer" htmlFor={`${id}-issuer`}>
          <Select id={`${id}-issuer`} value={issuer} disabled={Boolean(program)} onChange={event => setIssuer(event.target.value)}>
            <option value="sandbox">BitoCard sandbox</option>
            <option value="bitnob">Bitnob</option>
            <option value="bitnob_sandbox">Bitnob sandbox</option>
            <option value="kora">Kora</option>
            <option value="kora_sandbox">Kora sandbox</option>
          </Select>
        </Field>
        <Field label="Card network" htmlFor={`${id}-brand`}>
          <Select id={`${id}-brand`} value={brand} onChange={event => setBrand(event.target.value === "mastercard" ? "mastercard" : "visa")}>
            <option value="visa">Visa</option>
            <option value="mastercard">Mastercard</option>
          </Select>
        </Field>
        <Field label="Load fee (%)" htmlFor={`${id}-funding`}>
          <Input id={`${id}-funding`} inputMode="decimal" value={fundingPercent} onChange={event => setFundingPercent(event.target.value)} />
        </Field>
        {programFields.map(item => (
          <Field key={item.key} label={item.label} htmlFor={`${id}-${item.key}`}>
            <Input id={`${id}-${item.key}`} inputMode="decimal" value={values[item.key] ?? ""} onChange={event => setValues(current => ({ ...current, [item.key]: event.target.value }))} />
          </Field>
        ))}
        <Field label="Loads a holder may make a day" htmlFor={`${id}-loads`}>
          <Input id={`${id}-loads`} inputMode="numeric" value={loadsADay} onChange={event => setLoadsADay(event.target.value)} />
        </Field>
      </div>
      <div className="mt-4">
        <Field label="Blocked merchant categories" htmlFor={`${id}-blocked`} hint="Four-digit codes the cards never pay, such as 7995 (gambling), 6051 (crypto) and 4829 (money transfer). Holders cannot unblock them.">
          <Input id={`${id}-blocked`} value={blocked} onChange={event => setBlocked(event.target.value)} />
        </Field>
      </div>
      <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-line p-3">
        <span className="text-sm font-semibold">Offer cards in this market</span>
        <Toggle checked={enabled} onChange={setEnabled} label="Offer cards in this market" />
      </div>
    </Dialog>
  );
}

/** Downloads every load, unload and card transaction of a period as CSV. */
function ReportDialog({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  const [range, setRange] = useState<DateRange>(defaultDateRange());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await downloadCardReport({ mode, from: range.from, to: range.to });
      onClose();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The report could not be downloaded.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Virtual cards report"
      description={`Every ${mode === "test" ? "sandbox" : "live"} load, unload and card transaction in the period, with its card, holder and amounts. Never card numbers.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={download} loading={busy}>
            Download CSV
          </Button>
        </>
      }
    >
      {problem ? <Notice tone="red">{problem}</Notice> : null}
      <DateRangePicker value={range} onChange={setRange} />
    </Dialog>
  );
}
