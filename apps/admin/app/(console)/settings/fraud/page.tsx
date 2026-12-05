"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Ban, Phone, ShieldAlert } from "lucide-react";
import { ActionDialog, Badge, Button, Card, CardHeader, errorMessage, Field, formatDateTime, Input, Notice, PageHeader, Skeleton, Tabs, Toggle } from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  type FraudView,
  type RecipientNumber,
  useBlockNumberMutation,
  useFraudNumbersQuery,
  useFraudSettingsQuery,
  useUnblockNumberMutation,
  useUpdateFraudSettingsMutation,
} from "@bitocard/api-client/admin";

function SettingsCard({ editable }: { editable: boolean }) {
  const settings = useFraudSettingsQuery();
  const [update, state] = useUpdateFraudSettingsMutation();
  const [draft, setDraft] = useState<{ max?: string; days?: string }>({});
  const data = settings.data;
  if (!data) return <Skeleton className="h-48 w-full" />;
  const max = draft.max ?? String(data.recipient_max_accounts);
  const days = draft.days ?? String(data.recipient_window_days);
  const changed = Number(max) !== data.recipient_max_accounts || Number(days) !== data.recipient_window_days;
  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <ShieldAlert className="size-5 text-brand-600" aria-hidden />
            Controls
          </span>
        }
        description="One person with many accounts: farmed Spin and win rewards or promotions cashed out to one phone. These stop it."
      />
      <div className="space-y-5 px-5 pb-5 sm:px-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-semibold">One number, many accounts</p>
            <p className="text-sm text-muted">Refuse airtime, data and mobile money to a number already topped up from the limit of different accounts in the window. Accounts already sending to it carry on.</p>
          </div>
          <Toggle label="One number, many accounts" checked={data.recipient_guard} disabled={!editable || state.isLoading} onChange={value => void update({ recipient_guard: value })} />
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field htmlFor="fraud-max" label="Accounts allowed per number">
            <Input id="fraud-max" type="number" min={1} max={50} value={max} disabled={!editable} onChange={event => setDraft({ ...draft, max: event.target.value })} />
          </Field>
          <Field htmlFor="fraud-days" label="Within (days)">
            <Input id="fraud-days" type="number" min={1} max={365} value={days} disabled={!editable} onChange={event => setDraft({ ...draft, days: event.target.value })} />
          </Field>
          {editable ? (
            <Button
              disabled={!changed || state.isLoading}
              onClick={async () => {
                const result = await update({ recipient_max_accounts: Number(max), recipient_window_days: Number(days) });
                if (!("error" in result)) setDraft({});
              }}
            >
              Save
            </Button>
          ) : null}
        </div>
        <div className="flex items-start justify-between gap-4 border-t border-line pt-5">
          <div>
            <p className="font-semibold">Spin and win needs a confirmed mobile number</p>
            <p className="text-sm text-muted">Once per number: a number already spun on one account never spins on another, and a blocked number never spins.</p>
          </div>
          <Toggle label="Spin and win needs a confirmed mobile number" checked={data.spin_requires_phone} disabled={!editable || state.isLoading} onChange={value => void update({ spin_requires_phone: value })} />
        </div>
        {state.error ? <Notice tone="red">{errorMessage(state.error)}</Notice> : null}
        <p className="text-xs text-muted">Last changed {formatDateTime(data.updated_at)}.</p>
      </div>
    </Card>
  );
}

function NumberCard({ number, canBlock, canUnblock }: { number: RecipientNumber; canBlock: boolean; canUnblock: boolean }) {
  const [blocking, setBlocking] = useState(false);
  const [block] = useBlockNumberMutation();
  const [unblock, unblockState] = useUnblockNumberMutation();
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Phone className="size-4 text-muted" aria-hidden />
          <span className="font-mono font-semibold">{number.phone}</span>
          <Badge tone={number.accounts_in_window > 1 ? "amber" : "grey"}>{`${number.accounts_in_window} accounts in the window`}</Badge>
          {number.blocked ? <Badge tone="red">Blocked</Badge> : null}
        </div>
        {number.blocked ? (
          canUnblock ? (
            <Button variant="secondary" disabled={unblockState.isLoading} onClick={() => void unblock(number.phone)}>
              Unblock
            </Button>
          ) : null
        ) : canBlock ? (
          <Button variant="secondary" onClick={() => setBlocking(true)}>
            <Ban className="size-4" aria-hidden />
            Block number
          </Button>
        ) : null}
      </div>
      {number.blocked ? <p className="mt-1 text-sm text-red-700">{`Blocked ${formatDateTime(number.blocked.created_at)}: ${number.blocked.reason}`}</p> : null}
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Accounts that sent to it</p>
          <ul className="mt-1 space-y-1 text-sm">
            {number.accounts.map(person => (
              <li key={person.id}>
                <AppLink href={`/storefront/customers/${person.id}`} className="font-medium text-blue-600 hover:underline">
                  {person.name ?? "Unknown"}
                </AppLink>{" "}
                <span className="text-muted">{`${person.email ?? person.status} · ${person.store ?? ""} · ${person.uses} top-ups, last ${formatDateTime(person.last_at)}`}</span>
              </li>
            ))}
            {!number.accounts.length ? <li className="text-muted">None yet.</li> : null}
          </ul>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Refused</p>
          <ul className="mt-1 space-y-1 text-sm">
            {number.refused.map(person => (
              <li key={person.id}>
                <AppLink href={`/storefront/customers/${person.id}`} className="font-medium text-blue-600 hover:underline">
                  {person.name ?? "Unknown"}
                </AppLink>{" "}
                <span className="text-muted">{`${person.reason === "blocked" ? "number blocked" : "too many accounts"} · ${person.attempts} tries, last ${formatDateTime(person.last_at)}`}</span>
              </li>
            ))}
            {!number.refused.length ? <li className="text-muted">Nothing refused.</li> : null}
          </ul>
        </div>
      </div>
      <ActionDialog
        open={blocking}
        onClose={() => setBlocking(false)}
        tone="danger"
        title={`Block ${number.phone}?`}
        description="Nothing is sent to it again (airtime, data, mobile money), from any account, and an account with it confirmed cannot spin. The reason is kept with it."
        confirmLabel="Block number"
        onConfirm={reason => block({ phone: number.phone, reason }).unwrap()}
      />
    </li>
  );
}

function FraudControls() {
  const admin = useAdmin();
  const asked = useSearchParams().get("phone") ?? "";
  const [view, setView] = useState<FraudView>("flagged");
  const [search, setSearch] = useState(asked);
  const [phone, setPhone] = useState(asked);
  const numbers = useFraudNumbersQuery(phone ? { phone } : { view });
  const [blockNew, setBlockNew] = useState(false);
  const [newNumber, setNewNumber] = useState("");
  const [block] = useBlockNumberMutation();

  return (
    <AdminShell section="settings" current="/settings/fraud" crumbs={[{ label: "Settings", href: "/settings" }, { label: "Fraud controls" }]}>
      <PageHeader
        title="Fraud controls"
        description="Stop one person using many accounts to farm Spin and win and promotions, then cash out to one phone: limit how many accounts top up a number, block numbers, and require a confirmed number to spin."
        actions={
          can(admin, "operations", "support") ? (
            <Button onClick={() => setBlockNew(true)}>
              <Ban className="size-4" aria-hidden />
              Block a number
            </Button>
          ) : null
        }
      />
      <SettingsCard editable={can(admin, "operations")} />
      <Card>
        <CardHeader title="Numbers" description="Numbers refused, sent to from the most accounts, or blocked, with every account involved." />
        <div className="flex flex-col gap-3 px-5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <Tabs
            label="Numbers"
            variant="pills"
            value={view}
            onChange={next => {
              setPhone("");
              setSearch("");
              setView(next);
            }}
            items={[
              { value: "flagged", label: "Refused" },
              { value: "busiest", label: "Most accounts" },
              { value: "blocked", label: "Blocked" },
            ]}
          />
          <form
            className="flex gap-2"
            onSubmit={event => {
              event.preventDefault();
              setPhone(search.trim());
            }}
          >
            <Input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="+2348031234567" aria-label="Find a number" />
            <Button type="submit" variant="secondary">
              Find
            </Button>
          </form>
        </div>
        <div className="px-5 pb-3 sm:px-6">
          {numbers.isLoading ? (
            <Skeleton className="mt-4 h-32 w-full" />
          ) : numbers.error ? (
            <Notice tone="red">{errorMessage(numbers.error)}</Notice>
          ) : numbers.data?.data.length ? (
            <ul className="divide-y divide-line">
              {numbers.data.data.map(number => (
                <NumberCard key={number.phone} number={number} canBlock={can(admin, "operations", "support")} canUnblock={can(admin, "operations")} />
              ))}
            </ul>
          ) : (
            <p className="py-10 text-center text-sm text-muted">{phone ? "Nothing about that number." : "Nothing here."}</p>
          )}
        </div>
      </Card>
      <ActionDialog
        open={blockNew}
        onClose={() => setBlockNew(false)}
        tone="danger"
        title="Block a number"
        description="Nothing is sent to it from any account, and an account with it confirmed cannot spin."
        confirmLabel="Block number"
        onConfirm={async reason => {
          await block({ phone: newNumber.trim(), reason }).unwrap();
          setNewNumber("");
        }}
      >
        <Field htmlFor="fraud-new-number" label="Mobile number, with its country code">
          <Input id="fraud-new-number" value={newNumber} onChange={event => setNewNumber(event.target.value)} placeholder="+2348031234567" />
        </Field>
      </ActionDialog>
    </AdminShell>
  );
}

/** Settings > Fraud controls (`/v1/admin/fraud`): every admin reads, operations change the controls, support blocks. */
export default function FraudControlsPage() {
  return (
    <Suspense fallback={null}>
      <FraudControls />
    </Suspense>
  );
}
