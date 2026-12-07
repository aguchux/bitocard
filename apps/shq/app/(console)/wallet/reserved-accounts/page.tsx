"use client";

import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { Check, Copy, Landmark, PiggyBank, ShieldCheck } from "lucide-react";
import { Button, Card, Dialog, EmptyState, errorMessage, Field, formatMoney, Input, Notice, PageHeader, QueryView, Select, Skeleton } from "@bitocard/admin-ui";
import {
  type BvnCheck,
  type ReservedAccount,
  useBvnCheckQuery,
  useCreateReservedAccountsMutation,
  usePublicCountryQuery,
  useReservedAccountsQuery,
  useResellerSettingsQuery,
  useSimulateDepositMutation,
  useStartBvnCheckMutation,
  useValidationBanksQuery,
  useWalletQuery,
} from "@bitocard/api-client/reseller";
import { parseMoney } from "@bitocard/api-client/money";
import { MoneyField } from "@/components/money-field";
import { ShqShell } from "@/components/shq-shell";
import { can, useReseller } from "@/components/reseller";

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Copy ${label}`}
      icon={copied ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          /* clipboard blocked: the value is on screen to copy by hand */
        }
      }}
    >
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

function AccountCard({ account, onSimulate }: { account: ReservedAccount; onSimulate?: () => void }) {
  const rows = [
    { label: "Bank", value: account.bank_name },
    { label: "Account number", value: account.account_number, mono: true },
    { label: "Account name", value: account.account_name },
  ];
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
          <Landmark className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="truncate font-bold text-ink">{account.bank_name}</p>
          <p className="text-xs text-muted">{`Transfers in ${account.currency}`}</p>
        </div>
      </div>
      <dl className="mt-4 divide-y divide-line">
        {rows.map(row => (
          <div key={row.label} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <dt className="text-xs font-medium uppercase tracking-wide text-subtle">{row.label}</dt>
              <dd className={row.mono ? "break-all font-mono text-lg font-semibold tracking-wider text-ink" : "break-words text-sm text-ink"}>{row.value}</dd>
            </div>
            <CopyButton value={row.value} label={row.label.toLowerCase()} />
          </div>
        ))}
      </dl>
      {onSimulate ? (
        <div className="mt-4 border-t border-line pt-4">
          <Button variant="secondary" size="sm" icon={<PiggyBank className="size-4" aria-hidden />} onClick={onSimulate}>
            Simulate a transfer
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

/** Creates the wallet's reserved accounts. Nigeria needs the owner's BVN: sent to the bank once and never kept here or by BitoCard. */
const bvnReasons: Record<string, string> = {
  name_mismatch: "The name on the BVN does not match the verified business owner.",
  bvn_consent_declined: "Consent was declined on the bank's page.",
  expired: "The check was not finished in time.",
};

/**
 * Nigeria, live: the owner's BVN is checked with Flutterwave (consent on the bank's page) and must match the verified
 * owner before accounts are opened. BitoCard keeps the BVN encrypted only until the accounts exist.
 */
function BvnStep({ check, owner, onRefresh, refreshing }: { check: BvnCheck | undefined; owner: boolean; onRefresh: () => void; refreshing: boolean }) {
  const id = useId();
  const [bvn, setBvn] = useState("");
  const [consent, setConsent] = useState(false);
  const [start, state] = useStartBvnCheckMutation();
  const valid = /^\d{11}$/.test(bvn);

  const begin = async (event: FormEvent) => {
    event.preventDefault();
    const started = await start({ bvn, consent: true })
      .unwrap()
      .catch(() => null);
    setBvn("");
    // Flutterwave's consent page; it returns here when done.
    if (started?.url) window.location.assign(started.url);
  };

  if (check?.status === "in_progress" && check.url) {
    return (
      <div className="mx-auto max-w-md space-y-3 text-center">
        <p className="text-sm text-muted">Your BVN check is waiting for your consent on the bank&apos;s page.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <a href={check.url} className="inline-flex min-h-11 items-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600">
            Continue the BVN check
          </a>
          <Button variant="secondary" loading={refreshing} onClick={onRefresh}>
            I have finished
          </Button>
        </div>
      </div>
    );
  }
  if (!owner) {
    return <Notice tone="grey">The business owner needs to check their BVN before bank transfer accounts can be opened.</Notice>;
  }
  return (
    <form onSubmit={begin} className="mx-auto max-w-md space-y-4" noValidate>
      {check && check.reason ? <Notice tone="red">{bvnReasons[check.reason] ?? "The BVN check did not pass. Try again."}</Notice> : null}
      {state.error ? <Notice tone="red">{errorMessage(state.error)}</Notice> : null}
      <Field
        label="Your Bank Verification Number (BVN)"
        htmlFor={`${id}-bvn`}
        hint="The bank needs the business owner's BVN to open the account. BitoCard keeps it encrypted only until your accounts are opened."
      >
        <Input
          id={`${id}-bvn`}
          inputMode="numeric"
          autoComplete="off"
          maxLength={11}
          value={bvn}
          onChange={event => setBvn(event.target.value.replace(/\D/g, ""))}
          aria-invalid={bvn && !valid ? true : undefined}
        />
      </Field>
      <label className="flex items-start gap-3 rounded-xl border border-line p-4 text-sm">
        <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} className="mt-0.5 size-5 shrink-0 accent-brand-500" />
        <span>I agree to BitoCard checking my BVN with Flutterwave, and that its name must match my verified identity.</span>
      </label>
      <Button type="submit" className="w-full" icon={<ShieldCheck className="size-4" aria-hidden />} loading={state.isLoading} disabled={!valid || !consent}>
        Check my BVN
      </Button>
    </form>
  );
}

/** The latest date of birth allowed: 18 years ago today (YYYY-MM-DD). */
const adultBirthDateMax = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
};

/** The API's error code, if the error is one of its answers. */
const codeOf = (error: unknown) => (error as { data?: { error?: { code?: string } } } | undefined)?.data?.error?.code;

function CreateAccounts({ nigeria, sandbox, staticOnly }: { nigeria: boolean; sandbox: boolean; staticOnly: boolean }) {
  const { membership } = useReseller();
  const phoneId = useId();
  const birthId = useId();
  const [phone, setPhone] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [enteredBvn, setEnteredBvn] = useState("");
  const bvnId = useId();
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const bankId = useId();
  const accountId = useId();
  // Live accounts are switched on by BitoCard per reseller, except where the wallet is funded only through its account
  // number (Nigeria and Ghana), which every reseller may open; the sandbox always offers them.
  const settings = useResellerSettingsQuery(undefined, { skip: sandbox || staticOnly });
  const switchedOn = sandbox || staticOnly || Boolean(settings.data?.features.reserved_accounts);
  const ghana = membership.reseller.country === "GH";
  // Nigeria: where Flutterwave comes first the owner's BVN check comes before the account; where Paystack comes first the
  // BVN and date of birth are entered on this form instead, as customers do (`required: false`).
  const asksBvn = !sandbox && nigeria && switchedOn;
  const bvn = useBvnCheckQuery(undefined, { skip: !asksBvn });
  const needsBvn = asksBvn && bvn.data?.required !== false;
  const bvnOnForm = asksBvn && bvn.data?.required === false;
  const bvnValid = /^\d{11}$/.test(enteredBvn);
  const needsBirthDate = !sandbox && (staticOnly || (nigeria && switchedOn && bvn.data?.required === false));
  // Paystack validates the owner with a bank account linked to the BVN before it opens the account number.
  const needsBank = asksBvn && bvn.data?.bank_account === true;
  const banks = useValidationBanksQuery(undefined, { skip: !needsBank });
  const tenDigits = (value: string) => /^\d{10}$/.test(value);
  const bankValid = Boolean(bankCode) && tenDigits(accountNumber);
  const list = useReservedAccountsQuery();
  const validation = list.data?.validation ?? null;
  const [create, state] = useCreateReservedAccountsMutation();
  // Paystack checking the details is not an error: the list says so.
  const failure = state.error && codeOf(state.error) !== "reserved_account_validating" ? state.error : null;

  const body = (() => {
    if (!sandbox && !staticOnly && settings.isLoading) return <Skeleton className="mx-auto h-24 w-full max-w-md" />;
    if (!switchedOn) {
      return <Notice tone="grey" title="Not switched on for your account yet">BitoCard needs to enable virtual accounts for your business. Contact support or use a payment gateway to top up.</Notice>;
    }
    if (asksBvn && bvn.isLoading) return <Skeleton className="mx-auto h-24 w-full max-w-md" />;
    if (validation?.status === "checking") {
      return (
        <div className="mx-auto max-w-md space-y-3">
          <Notice tone="amber" title="Paystack is checking your details">
            Paystack is checking the BVN and bank account. Your account number appears here once they pass, usually within a few minutes. We will also tell you.
          </Notice>
          <Button variant="secondary" className="w-full" loading={list.isFetching} onClick={() => void list.refetch()}>Check again</Button>
        </div>
      );
    }
    if (needsBvn && !bvn.data?.verified) {
      if (bvn.isLoading) return <Skeleton className="mx-auto h-24 w-full max-w-md" />;
      return <BvnStep check={bvn.data} owner={membership.role === "owner"} onRefresh={bvn.refetch} refreshing={bvn.isFetching} />;
    }
    return (
      <div className="mx-auto max-w-md space-y-4">
        {needsBvn ? <Notice tone="green">Your BVN is verified.</Notice> : null}
        {validation?.status === "failed" ? (
          <Notice tone="red" title="Paystack could not validate your details">{validation.reason} Check the BVN and bank account, then try again.</Notice>
        ) : null}
        {failure ? <Notice tone="red">{errorMessage(failure)}</Notice> : null}
        {bvnOnForm ? (
          <Field label="Business owner's BVN" htmlFor={bvnId} hint="The bank needs it to open your account number. BitoCard does not keep it.">
            <Input
              id={bvnId}
              inputMode="numeric"
              autoComplete="off"
              maxLength={11}
              value={enteredBvn}
              onChange={event => setEnteredBvn(event.target.value.replace(/\D/g, ""))}
              aria-invalid={enteredBvn && !bvnValid ? true : undefined}
            />
          </Field>
        ) : null}
        {needsBank ? (
          <>
            <Field label="Bank of an account linked to the BVN" htmlFor={bankId} hint="Paystack checks the BVN with an account in the owner's name. Nothing is taken from it.">
              <Select id={bankId} value={bankCode} disabled={banks.isLoading} onChange={event => setBankCode(event.target.value)}>
                <option value="">{banks.isLoading ? "Loading banks…" : "Choose the bank"}</option>
                {banks.data?.data.map(bank => <option key={bank.code} value={bank.code}>{bank.name}</option>)}
              </Select>
            </Field>
            {banks.error ? <Notice tone="red">{errorMessage(banks.error)}</Notice> : null}
            <Field label="Account number" htmlFor={accountId}>
              <Input
                id={accountId}
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                value={accountNumber}
                onChange={event => setAccountNumber(event.target.value.replace(/\D/g, ""))}
                aria-invalid={accountNumber && !tenDigits(accountNumber) ? true : undefined}
              />
            </Field>
          </>
        ) : null}
        {needsBirthDate ? (
          <Field label="Owner's date of birth" htmlFor={birthId} hint="The business owner's, as on their ID. They must be 18 or older.">
            <Input id={birthId} type="date" max={adultBirthDateMax()} value={birthDate} onChange={event => setBirthDate(event.target.value)} />
          </Field>
        ) : null}
        {sandbox ? null : (
          <Field label={ghana ? "Ghanaian phone number" : "Phone number"} htmlFor={phoneId} hint={ghana ? "The bank opens the account with it. Leave blank to use the owner's verified number." : "Leave blank to use the owner's number on file."}>
            <Input id={phoneId} type="tel" autoComplete="tel" maxLength={16} value={phone} onChange={event => setPhone(event.target.value)} />
          </Field>
        )}
        <Button
          className="w-full"
          loading={state.isLoading}
          disabled={(needsBirthDate && !birthDate) || (bvnOnForm && !bvnValid) || (needsBank && !bankValid)}
          onClick={() => {
            const body = {
              ...(phone.trim() ? { phone: phone.trim() } : {}),
              ...(needsBirthDate && birthDate ? { date_of_birth: birthDate } : {}),
              ...(bvnOnForm ? { bvn: enteredBvn } : {}),
              ...(needsBank ? { bank_code: bankCode, account_number: accountNumber } : {}),
            };
            void create(Object.keys(body).length ? body : undefined);
          }}
        >
          Get my account number
        </Button>
      </div>
    );
  })();

  return (
    <Card className="p-5 sm:p-6">
      <EmptyState title="Get a virtual account" icon={<Landmark className="size-6" aria-hidden />}>
        Get a dedicated bank account number. Transfers to it top up your wallet automatically.
      </EmptyState>
      {body}
    </Card>
  );
}

function SimulateDeposit({ account, onClose }: { account: ReservedAccount | null; onClose: () => void }) {
  const id = useId();
  const [value, setValue] = useState("");
  const [simulate, state] = useSimulateDepositMutation();
  const [done, setDone] = useState<string | null>(null);
  const amount = account ? parseMoney(value, account.currency) : null;
  const close = () => {
    setValue("");
    setDone(null);
    state.reset();
    onClose();
  };
  return (
    <Dialog
      open={account !== null}
      onClose={close}
      title="Simulate a bank transfer"
      description="Sandbox only: credits your test wallet as if a transfer had arrived."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {done ? "Close" : "Cancel"}
          </Button>
          <Button
            loading={state.isLoading}
            disabled={!account || amount === null || amount < 100}
            onClick={async () => {
              if (!account || amount === null) return;
              const result = await simulate({ id: account.id, amount })
                .unwrap()
                .catch(() => null);
              if (result) {
                setDone(result.credited ? `${formatMoney(result.amount, result.currency)} added to your test wallet.` : "The transfer was received but not credited.");
                setValue("");
              }
            }}
          >
            Send test transfer
          </Button>
        </>
      }
    >
      {account ? (
        <div className="space-y-4">
          {state.error ? <Notice tone="red">{errorMessage(state.error)}</Notice> : null}
          {done ? <Notice tone="green">{done}</Notice> : null}
          <Field label="Amount" htmlFor={`${id}-amount`} hint={`At least ${formatMoney(100, account.currency)}.`}>
            <MoneyField id={`${id}-amount`} currency={account.currency} placeholder="5,000" value={value} onValueChange={setValue} />
          </Field>
        </div>
      ) : null}
    </Dialog>
  );
}

export default function ReservedAccountsPage() {
  const { membership, mode } = useReseller();
  const allowed = can(membership, "admin", "finance");
  const sandbox = mode === "test";
  const accounts = useReservedAccountsQuery(undefined, { skip: !allowed });
  const country = usePublicCountryQuery(membership.reseller.country ?? "", { skip: !membership.reseller.country });
  // Nigeria and Ghana: the country wallet is funded only through its account number.
  const wallet = useWalletQuery(undefined, { skip: !allowed });
  // Funded through the account number (Nigeria also takes Paystack beside it): every reseller may open one.
  const staticOnly = Boolean(wallet.data?.static_account_funding ?? wallet.data?.static_account_only);
  // Offered country by country; a country that does not offer them yet shows a notice instead of the create form.
  const offered = country.data?.reserved_accounts !== false || staticOnly;
  const [simulating, setSimulating] = useState<ReservedAccount | null>(null);

  return (
    <ShqShell section="wallet" current="/wallet/reserved-accounts" crumbs={[{ label: "Wallet", href: "/wallet" }, { label: "Virtual accounts" }]}>
      <PageHeader title="Virtual accounts" description="Fund your wallet by transferring to your dedicated bank account number." />
      {!allowed ? (
        <Notice tone="grey" title="No access to virtual accounts">
          Only the owner, admins and finance members can see these accounts.
        </Notice>
      ) : (
        <QueryView
          query={accounts}
          message={error => errorMessage(error, "Could not load your accounts.")}
          loading={
            <div className="grid gap-4 md:grid-cols-2" aria-busy="true" aria-label="Loading">
              <Skeleton className="h-64 w-full" />
              <Skeleton className="h-64 w-full" />
            </div>
          }
        >
          {({ data: list }) =>
            list.length === 0 && !offered ? (
              <Notice tone="grey" title="Not offered in your country yet">
                {`Virtual accounts are not available in ${country.data?.name ?? "your country"} yet. You can use a payment gateway on the Top-ups page.`}
              </Notice>
            ) : list.length === 0 ? (
              <CreateAccounts nigeria={membership.reseller.country === "NG"} sandbox={sandbox} staticOnly={staticOnly} />
            ) : (
              <>
                <Notice tone="blue" title="How it works">
                  Transfer from any bank to an account below. Your wallet is credited once the bank confirms the transfer, usually within minutes. Bank charges may apply.
                  {sandbox ? " These are sandbox accounts: real transfers to them are not credited." : ""}
                </Notice>
                <div className="grid gap-4 md:grid-cols-2">
                  {list.map(account => (
                    <AccountCard key={account.id} account={account} onSimulate={sandbox ? () => setSimulating(account) : undefined} />
                  ))}
                </div>
                {wallet.data?.static_account_only ? null : <p className="text-sm text-muted">
                  Prefer to pay by card?{" "}
                  <Link href="/wallet/top-ups" className="font-semibold text-brand-600 underline-offset-2 hover:underline">
                    Top up through the payment page
                  </Link>
                  .
                </p>}
              </>
            )
          }
        </QueryView>
      )}
      <SimulateDeposit account={simulating} onClose={() => setSimulating(null)} />
    </ShqShell>
  );
}
