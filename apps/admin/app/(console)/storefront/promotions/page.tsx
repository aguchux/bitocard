"use client";

import { useState } from "react";
import { Gift, Percent, Share2 } from "lucide-react";
import {
  ActionDialog,
  Badge,
  Button,
  Card,
  CardHeader,
  DataTable,
  ErrorState,
  errorMessage,
  Field,
  FilterSelect,
  formatDateTime,
  formatMoney,
  Input,
  Notice,
  PageHeader,
  StatCard,
  Toggle,
  type Column,
} from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  type PromotionGrant,
  type PromotionKind,
  type PromotionSettings,
  type PromotionsUpdate,
  type PromotionTotal,
  useCountriesQuery,
  usePromotionGrantsQuery,
  usePromotionsQuery,
  useUpdatePromotionsMutation,
} from "@bitocard/api-client/admin";
import { dollars, isoOf, localInput, toCents, topUpState } from "@/components/promotions";

const kindLabels: Record<PromotionKind, string> = { welcome: "Welcome bonus", top_up: "Top-up bonus", referral: "Referral bonus" };

/** One card's Save: confirms what changes, then saves it (step-up asked by the shell when needed). */
function SaveBar({ editable, disabled, error, summary, onSave }: { editable: boolean; disabled?: boolean; error?: string | null; summary: string; onSave: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  if (!editable) return <p className="px-5 pb-5 text-xs text-muted sm:px-6">Finance and operations change promotions.</p>;
  return (
    <div className="flex flex-col gap-3 border-t border-line px-5 py-4 sm:px-6">
      {error ? <Notice tone="red">{error}</Notice> : null}
      <div>
        <Button onClick={() => setOpen(true)} disabled={disabled}>
          Save
        </Button>
      </div>
      <ActionDialog open={open} onClose={() => setOpen(false)} title="Save these promotion settings?" description={summary} confirmLabel="Save" requireReason={false} onConfirm={() => onSave()} />
    </div>
  );
}

function WelcomeCard({ settings, editable, save }: { settings: PromotionSettings; editable: boolean; save: (body: PromotionsUpdate) => Promise<unknown> }) {
  const [enabled, setEnabled] = useState(settings.welcome.enabled);
  const [web, setWeb] = useState(dollars(settings.welcome.web));
  const [app, setApp] = useState(dollars(settings.welcome.app));
  const webCents = toCents(web);
  const appCents = toCents(app);
  const invalid = webCents === null || appCents === null || webCents > 10_000 || appCents > 10_000;
  return (
    <Card>
      <CardHeader title="Welcome bonus" description="Once per person, paid to their US dollar wallet when they confirm their email. Store credit: spent on products, never withdrawn." />
      <div className="grid gap-4 border-t border-line px-5 py-4 sm:grid-cols-3 sm:px-6">
        <div className="flex items-center justify-between gap-3 sm:col-span-3">
          <span className="font-semibold text-ink">Pay the welcome bonus</span>
          <Toggle label="Pay the welcome bonus" checked={enabled} disabled={!editable} onChange={setEnabled} />
        </div>
        <Field label="Signed up on the web (US$)" htmlFor="welcome-web" hint="bitocard.com">
          <Input id="welcome-web" inputMode="decimal" value={web} disabled={!editable} onChange={event => setWeb(event.target.value)} />
        </Field>
        <Field label="Signed up in the app (US$)" htmlFor="welcome-app" hint="BitoCard's mobile app">
          <Input id="welcome-app" inputMode="decimal" value={app} disabled={!editable} onChange={event => setApp(event.target.value)} />
        </Field>
      </div>
      <SaveBar
        editable={editable}
        disabled={invalid}
        error={invalid ? "Enter amounts up to US$100.00." : null}
        summary={`Welcome bonus ${enabled ? "on" : "off"}: $${web} on the web, $${app} in the app.`}
        onSave={() => save({ welcome: { enabled, web: webCents!, app: appCents! } })}
      />
    </Card>
  );
}

function TopUpCard({ settings, editable, save }: { settings: PromotionSettings; editable: boolean; save: (body: PromotionsUpdate) => Promise<unknown> }) {
  const top = settings.top_up;
  const [enabled, setEnabled] = useState(top.enabled);
  const [percent, setPercent] = useState(String(top.percent));
  const [cap, setCap] = useState(top.max_usd === null ? "" : dollars(top.max_usd));
  const [startsAt, setStartsAt] = useState(localInput(top.starts_at));
  const [endsAt, setEndsAt] = useState(localInput(top.ends_at));
  const percentValue = Number(percent);
  const capCents = cap.trim() ? toCents(cap) : null;
  const badDates = Boolean(startsAt && endsAt && new Date(endsAt) <= new Date(startsAt));
  const invalid = !/^\d+(\.\d{1,2})?$/.test(percent.trim()) || percentValue > 50 || (cap.trim() !== "" && (capCents === null || capCents < 1)) || badDates;
  const state = topUpState(top);
  return (
    <Card>
      <CardHeader title="Top-up bonus" description="A share of every top-up (card, mobile money, bank transfer or bank deposit), added in the top-up's currency while it runs." actions={<Badge tone={state.tone}>{state.label}</Badge>} />
      <div className="grid gap-4 border-t border-line px-5 py-4 sm:grid-cols-2 sm:px-6">
        <div className="flex items-center justify-between gap-3 sm:col-span-2">
          <span className="font-semibold text-ink">Pay the top-up bonus</span>
          <Toggle label="Pay the top-up bonus" checked={enabled} disabled={!editable} onChange={setEnabled} />
        </div>
        <Field label="Bonus (% of the top-up)" htmlFor="top-up-percent" hint="Up to 50%.">
          <Input id="top-up-percent" inputMode="decimal" value={percent} disabled={!editable} onChange={event => setPercent(event.target.value)} />
        </Field>
        <Field label="Most per top-up (US$)" htmlFor="top-up-cap" hint="Empty for no cap. Converted at the wallet rate for other currencies.">
          <Input id="top-up-cap" inputMode="decimal" value={cap} disabled={!editable} onChange={event => setCap(event.target.value)} />
        </Field>
        <Field label="Starts" htmlFor="top-up-starts" hint="Empty: as soon as it is on.">
          <Input id="top-up-starts" type="datetime-local" value={startsAt} disabled={!editable} onChange={event => setStartsAt(event.target.value)} />
        </Field>
        <Field label="Ends" htmlFor="top-up-ends" hint="Empty: until switched off.">
          <Input id="top-up-ends" type="datetime-local" value={endsAt} disabled={!editable} onChange={event => setEndsAt(event.target.value)} />
        </Field>
      </div>
      <SaveBar
        editable={editable}
        disabled={invalid}
        error={badDates ? "The bonus must end after it starts." : invalid ? "Check the percentage (up to 50) and the cap." : null}
        summary={`Top-up bonus ${enabled ? "on" : "off"}: ${percent}%${cap.trim() ? `, at most $${cap} a top-up` : ", no cap"}${startsAt ? `, from ${new Date(startsAt).toLocaleString("en-GB")}` : ""}${endsAt ? ` until ${new Date(endsAt).toLocaleString("en-GB")}` : ""}.`}
        onSave={() => save({ top_up: { enabled, percent: percentValue, max_usd: capCents, starts_at: isoOf(startsAt), ends_at: isoOf(endsAt) } })}
      />
    </Card>
  );
}

function ReferralCard({ settings, editable, save }: { settings: PromotionSettings; editable: boolean; save: (body: PromotionsUpdate) => Promise<unknown> }) {
  const referral = settings.referral;
  const [enabled, setEnabled] = useState(referral.enabled);
  const [amount, setAmount] = useState(dollars(referral.amount));
  const [daily, setDaily] = useState(String(referral.daily_limit));
  const [total, setTotal] = useState(referral.total_limit === null ? "" : String(referral.total_limit));
  const cents = toCents(amount);
  const dailyValue = Number(daily);
  const totalValue = total.trim() ? Number(total) : null;
  const invalid = cents === null || cents > 10_000 || !Number.isInteger(dailyValue) || dailyValue < 1 || dailyValue > 1000 || (totalValue !== null && (!Number.isInteger(totalValue) || totalValue < 1));
  return (
    <Card>
      <CardHeader title="Referral bonus" description="Paid to the inviter's US dollar wallet, at once, when someone who signed up with their link confirms their email." />
      <div className="grid gap-4 border-t border-line px-5 py-4 sm:grid-cols-3 sm:px-6">
        <div className="flex items-center justify-between gap-3 sm:col-span-3">
          <span className="font-semibold text-ink">Pay referral bonuses</span>
          <Toggle label="Pay referral bonuses" checked={enabled} disabled={!editable} onChange={setEnabled} />
        </div>
        <Field label="Bonus per friend (US$)" htmlFor="referral-amount">
          <Input id="referral-amount" inputMode="decimal" value={amount} disabled={!editable} onChange={event => setAmount(event.target.value)} />
        </Field>
        <Field label="Most a day, per inviter" htmlFor="referral-daily">
          <Input id="referral-daily" inputMode="numeric" value={daily} disabled={!editable} onChange={event => setDaily(event.target.value)} />
        </Field>
        <Field label="Most in all, per inviter" htmlFor="referral-total" hint="Empty for no limit.">
          <Input id="referral-total" inputMode="numeric" value={total} disabled={!editable} onChange={event => setTotal(event.target.value)} />
        </Field>
      </div>
      <SaveBar
        editable={editable}
        disabled={invalid}
        error={invalid ? "Enter an amount up to US$100.00 and whole-number limits." : null}
        summary={`Referral bonus ${enabled ? "on" : "off"}: $${amount} per friend, at most ${daily} a day${totalValue ? ` and ${totalValue} in all` : ""} per inviter.`}
        onSave={() => save({ referral: { enabled, amount: cents!, daily_limit: dailyValue, total_limit: totalValue } })}
      />
    </Card>
  );
}

function MarketsCard({ settings, editable, save }: { settings: PromotionSettings; editable: boolean; save: (body: PromotionsUpdate) => Promise<unknown> }) {
  const countries = useCountriesQuery();
  const [chosen, setChosen] = useState<string[]>(settings.countries);
  const toggle = (code: string) => setChosen(current => (current.includes(code) ? current.filter(item => item !== code) : [...current, code]));
  return (
    <Card>
      <CardHeader title="Markets" description="The customer's country. With none ticked, the promotions run in every market." />
      <ul className="flex flex-wrap gap-2 border-t border-line px-5 py-4 sm:px-6">
        {countries.data?.data.map(country => (
          <li key={country.code}>
            <label className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line px-3 text-sm">
              <input type="checkbox" checked={chosen.includes(country.code)} disabled={!editable} onChange={() => toggle(country.code)} />
              {country.name}
            </label>
          </li>
        ))}
      </ul>
      <SaveBar editable={editable} summary={chosen.length ? `Promotions run only in: ${chosen.join(", ")}.` : "Promotions run in every market."} onSave={() => save({ countries: chosen })} />
    </Card>
  );
}

function PaidTotals({ title, rows }: { title: string; rows: PromotionTotal[] }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {rows.length ? (
        <ul className="mt-2 divide-y divide-line">
          {rows.map(row => (
            <li key={`${row.kind}-${row.mode}-${row.currency}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="min-w-0">
                {kindLabels[row.kind]} {row.mode === "test" ? <Badge tone="amber">Sandbox</Badge> : null}
              </span>
              <span className="font-semibold tabular-nums text-ink">
                {formatMoney(row.amount, row.currency)} <span className="font-normal text-muted">· {row.count.toLocaleString("en-GB")}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">Nothing paid.</p>
      )}
    </div>
  );
}

const grantColumns: Array<Column<PromotionGrant>> = [
  {
    key: "customer",
    header: "Customer",
    cell: row => (
      <AppLink href={`/storefront/customers/${row.customer.id}`} className="break-all text-brand-600 hover:underline">
        {row.customer.email}
      </AppLink>
    ),
  },
  { key: "kind", header: "Bonus", cell: row => kindLabels[row.kind] },
  { key: "amount", header: "Amount", align: "right", cell: row => <span className="font-semibold tabular-nums">{formatMoney(row.amount, row.currency)}</span> },
  { key: "channel", header: "Sign-up", hideOnMobile: true, cell: row => (row.channel === "app" ? "App" : row.channel === "web" ? "Web" : "—") },
  { key: "when", header: "When", hideOnMobile: true, cell: row => formatDateTime(row.created_at) },
];

function Grants() {
  const [kind, setKind] = useState<PromotionKind | "all">("all");
  const [cursors, setCursors] = useState<string[]>([]);
  const grants = usePromotionGrantsQuery({ ...(kind === "all" ? {} : { kind }), limit: 25, ...(cursors.length ? { starting_after: cursors[cursors.length - 1] } : {}) });
  const rows = grants.data?.data ?? [];
  return (
    <Card className="mt-4">
      <CardHeader title="Bonuses paid" description="Newest first." />
      <div className="px-5 py-3 sm:px-6">
        <FilterSelect
          id="promotion-kind"
          label="Show"
          value={kind}
          onChange={value => {
            setKind(value as PromotionKind | "all");
            setCursors([]);
          }}
          options={[{ value: "all", label: "Every bonus" }, ...(Object.keys(kindLabels) as PromotionKind[]).map(value => ({ value, label: kindLabels[value] }))]}
        />
      </div>
      <DataTable caption="Bonuses paid" columns={grantColumns} rows={grants.data?.data} rowKey={row => row.id} loading={grants.isLoading} error={grants.error ? errorMessage(grants.error) : null} onRetry={grants.refetch} empty="No bonuses paid yet." />
      <div className="flex gap-2 px-5 py-4 sm:px-6">
        {cursors.length ? (
          <Button variant="secondary" size="sm" onClick={() => setCursors([])}>
            Latest
          </Button>
        ) : null}
        {grants.data?.has_more && rows.length ? (
          <Button variant="secondary" size="sm" onClick={() => setCursors(current => [...current, rows[rows.length - 1]!.id])}>
            Older
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

/** Storefront > Promotions: BitoCard's own customers' welcome, top-up and referral bonuses (bitocard.com and the app). */
export default function PromotionsPage() {
  const admin = useAdmin();
  const overview = usePromotionsQuery();
  const [update] = useUpdatePromotionsMutation();
  const editable = can(admin, "finance", "operations");
  const settings = overview.data?.settings;
  const referrals = overview.data?.referrals;
  const save = (body: PromotionsUpdate) => update(body).unwrap();
  return (
    <AdminShell section="storefront" current="/storefront/promotions" crumbs={[{ label: "Storefront", href: "/storefront" }, { label: "Promotions" }]}>
      <PageHeader
        title="Promotions"
        description="Bonuses for BitoCard's own customers on bitocard.com and in the app, never resellers' stores. Every bonus is store credit in the customer's wallet: spent on products, never withdrawn."
      />
      {!settings && overview.error ? (
        <ErrorState message={errorMessage(overview.error)} onRetry={overview.refetch} />
      ) : !settings ? (
        <p className="mt-6 text-sm text-muted">Loading…</p>
      ) : (
        <>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <StatCard label="Welcome bonus" value={settings.welcome.enabled ? `$${dollars(settings.welcome.web)} web · $${dollars(settings.welcome.app)} app` : "Off"} icon={<Gift className="size-5" />} />
            <StatCard label="Top-up bonus" value={topUpState(settings.top_up).label === "Off" ? "Off" : `${settings.top_up.percent}% · ${topUpState(settings.top_up).label}`} icon={<Percent className="size-5" />} />
            <StatCard label="Referral bonus" value={settings.referral.enabled ? `$${dollars(settings.referral.amount)} per friend` : "Off"} icon={<Share2 className="size-5" />} />
          </div>
          {/* Keyed by when they were saved, so each card starts again from what is saved. */}
          <div className="mt-4 grid gap-4" key={settings.updated_at}>
            <WelcomeCard settings={settings} editable={editable} save={save} />
            <TopUpCard settings={settings} editable={editable} save={save} />
            <ReferralCard settings={settings} editable={editable} save={save} />
            <MarketsCard settings={settings} editable={editable} save={save} />
          </div>
          <Card className="mt-4">
            <CardHeader title="What was paid" description="Per bonus and currency, with how many." />
            <div className="grid gap-6 border-t border-line px-5 py-4 sm:grid-cols-2 sm:px-6">
              <PaidTotals title="This month" rows={overview.data!.paid.this_month} />
              <PaidTotals title="All time" rows={overview.data!.paid.all_time} />
            </div>
          </Card>
          {referrals ? (
            <Card className="mt-4">
              <CardHeader title="Referrals" description="Links opened and sign-ups with a referral code, on the web and in the app." />
              <dl className="grid grid-cols-2 gap-4 border-t border-line px-5 py-4 sm:grid-cols-4 sm:px-6">
                {[
                  ["Links opened (web)", referrals.visits_web],
                  ["Links opened (app)", referrals.visits_app],
                  ["Sign-ups (web)", referrals.signups_web],
                  ["Sign-ups (app)", referrals.signups_app],
                ].map(([label, value]) => (
                  <div key={label as string}>
                    <dt className="text-xs text-muted">{label}</dt>
                    <dd className="text-lg font-semibold tabular-nums text-ink">{(value as number).toLocaleString("en-GB")}</dd>
                  </div>
                ))}
              </dl>
              <div className="border-t border-line px-5 py-4 sm:px-6">
                <h3 className="text-sm font-semibold text-ink">Top inviters</h3>
                {referrals.top.length ? (
                  <ol className="mt-2 divide-y divide-line">
                    {referrals.top.map(row => (
                      <li key={row.customer_id} className="flex items-center justify-between gap-3 py-2 text-sm">
                        <AppLink href={`/storefront/customers/${row.customer_id}`} className="min-w-0 break-all text-brand-600 hover:underline">
                          {row.name ?? row.email ?? row.customer_id}
                        </AppLink>
                        <span className="shrink-0 tabular-nums text-muted">{row.rewarded.toLocaleString("en-GB")} rewarded</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="mt-2 text-sm text-muted">No referral bonuses paid yet.</p>
                )}
              </div>
            </Card>
          ) : null}
          <Grants />
        </>
      )}
    </AdminShell>
  );
}
