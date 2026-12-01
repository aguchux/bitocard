"use client";

import { useState, type FormEvent } from "react";
import { Copy, RefreshCw } from "lucide-react";
import { Button, Card, CardHeader, DataTable, errorMessage, Field, formatDateTime, formatRelative, Input, Notice, PageHeader, Select, StatusBadge } from "@bitocard/admin-ui";
import { AdminShell, AppLink } from "@bitocard/admin-ui/shell";
import {
  prestmitSandboxReport,
  type PrestmitSandboxOverview,
  usePrestmitSandboxBankAccountMutation,
  usePrestmitSandboxBuyMutation,
  usePrestmitSandboxQuery,
  usePrestmitSandboxRefreshMutation,
  usePrestmitSandboxSellMutation,
  usePrestmitSandboxWithdrawMutation,
} from "@bitocard/api-client/admin";

/** Prestmit's statuses on the badges' colours. */
function tone(status: string) {
  if (["COMPLETED", "APPROVED", "SUCCESS"].includes(status)) return "active";
  if (["REJECTED", "FAILED", "ERROR"].includes(status)) return "failed";
  return "pending";
}

/**
 * Orders > Prestmit sandbox tests: real sell (approved and rejected), buy and withdrawal runs against Prestmit's sandbox,
 * with Prestmit's references and the webhooks it sent, and a report to send Prestmit before going live.
 */
export default function PrestmitSandboxPage() {
  const overview = usePrestmitSandboxQuery();
  const data = overview.data;
  return (
    <AdminShell section="orders" current="/orders/prestmit-sandbox" crumbs={[{ label: "Orders", href: "/orders" }, { label: "Prestmit sandbox tests" }]}>
      <PageHeader
        title="Prestmit sandbox tests"
        description="Real runs against Prestmit’s sandbox: sell (approved and rejected), buy and withdrawal, with Prestmit’s references and webhooks, to show Prestmit before going live."
        actions={<Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => overview.refetch()} loading={overview.isFetching}>Refresh</Button>}
      />
      {overview.error && !data ? <Notice tone="red" title="Could not load">{errorMessage(overview.error)}</Notice> : null}
      {data ? <Setup data={data} /> : null}
      {data?.sandbox && data.configured ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <SellCard data={data} />
          <BuyCard data={data} />
          <WithdrawCard data={data} />
          <BankAccountCard data={data} />
        </div>
      ) : null}
      {data ? <Runs data={data} /> : null}
    </AdminShell>
  );
}

function Setup({ data }: { data: PrestmitSandboxOverview }) {
  if (!data.sandbox) {
    return (
      <Notice tone="amber" title="Prestmit is live">
        These tests run only against Prestmit’s sandbox. Turn on Sandbox and save the sandbox API key, secret, webhook secret and account PIN in <AppLink href="/settings/integrations" className="font-semibold underline">Settings &gt; Integrations &gt; Prestmit</AppLink>. Switch it off again before going live.
      </Notice>
    );
  }
  const missing = [!data.configured && "the API key and secret", !data.webhook_secret && "the webhook secret", !data.account_pin && "the account PIN (withdrawals need it)"].filter(Boolean);
  return (
    <div className="space-y-3">
      {missing.length ? <Notice tone="amber" title="Not set up yet">Save {missing.join(", ")} in Settings &gt; Integrations &gt; Prestmit.</Notice> : null}
      <Notice title="Webhooks">
        In Prestmit’s sandbox console (Developers), set the webhook address to <span className="break-all font-mono text-xs">{data.webhook_url}</span>. Webhooks about these tests are recorded on them.
      </Notice>
      {data.account ? (
        <Notice tone={data.account.withdrawal_2fa || data.account.frozen ? "amber" : "blue"} title="Sandbox account">
          Naira balance {data.account.naira_balance === null ? "unknown" : `₦${data.account.naira_balance.toLocaleString("en-NG")}`}
          {data.account.has_account_pin ? "" : " · no account PIN set on Prestmit"}
          {data.account.withdrawal_2fa ? " · withdrawal 2FA is on: turn it off, or withdrawals and buys through the API are refused" : ""}
          {data.account.frozen ? " · the account is frozen" : ""}
        </Notice>
      ) : null}
      {data.errors.length ? <Notice tone="red" title="Prestmit’s sandbox did not answer everything">{data.errors.join(" · ")}</Notice> : null}
    </div>
  );
}

function useSubmit<T>(run: () => Promise<T>) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return {
    error,
    done,
    submit: async (event: FormEvent, success: (result: T) => string) => {
      event.preventDefault();
      setError(null);
      setDone(null);
      try {
        setDone(success(await run()));
      } catch (problem) {
        setError(errorMessage(problem));
      }
    },
  };
}

function SellCard({ data }: { data: PrestmitSandboxOverview }) {
  const [sell, state] = usePrestmitSandboxSellMutation();
  const [kind, setKind] = useState<"sell_approved" | "sell_rejected">("sell_approved");
  const [card, setCard] = useState(data.sell_cards[0]?.id ?? "");
  const [amount, setAmount] = useState(String(data.sell_cards[0]?.minimum ?? 25));
  const [code, setCode] = useState("TEST-0000-1111");
  const form = useSubmit(() => sell({ kind, card_id: card, amount: Number(amount), code }).unwrap());
  return (
    <Card>
      <CardHeader title="1 and 2. Sell a gift card" description="Sends an e-code trade. Then ask Prestmit to approve the first and reject the second, and check them here." />
      <form className="grid gap-3 p-5 sm:p-6" onSubmit={event => form.submit(event, test => `Sent: Prestmit reference ${test.provider_reference ?? "none"} (${test.status}).`)}>
        <Field label="Outcome to ask Prestmit for" htmlFor="sell-kind">
          <Select id="sell-kind" value={kind} onChange={event => setKind(event.target.value as typeof kind)}>
            <option value="sell_approved">Approved</option>
            <option value="sell_rejected">Rejected</option>
          </Select>
        </Field>
        <Field label="Card" htmlFor="sell-card">
          <Select id="sell-card" value={card} onChange={event => setCard(event.target.value)}>
            {data.sell_cards.map(item => <option key={item.id} value={item.id}>{`${item.name} · ₦${item.rate}/unit · from ${item.minimum}`}</option>)}
          </Select>
        </Field>
        <Field label="Card value" htmlFor="sell-amount">
          <Input id="sell-amount" inputMode="numeric" value={amount} onChange={event => setAmount(event.target.value)} />
        </Field>
        <Field label="Test e-code" htmlFor="sell-code" hint="Only its last 4 characters are kept here.">
          <Input id="sell-code" value={code} onChange={event => setCode(event.target.value)} />
        </Field>
        <Outcome error={form.error} done={form.done} />
        <Button type="submit" loading={state.isLoading} disabled={!card}>Send sell trade</Button>
      </form>
    </Card>
  );
}

function BuyCard({ data }: { data: PrestmitSandboxOverview }) {
  const [buy, state] = usePrestmitSandboxBuyMutation();
  const [sku, setSku] = useState(data.buy_cards[0]?.sku ?? "");
  const card = data.buy_cards.find(item => item.sku === sku);
  const [price, setPrice] = useState(String(data.buy_cards[0]?.min_price ?? 10));
  const form = useSubmit(() => buy({ sku, price: Number(price) }).unwrap());
  return (
    <Card>
      <CardHeader title="3. Buy a gift card" description="Buys one card from the sandbox’s Naira wallet. Its codes are not kept, only how many came." />
      <form className="grid gap-3 p-5 sm:p-6" onSubmit={event => form.submit(event, test => `Bought: Prestmit reference ${test.provider_reference ?? "none"} (${test.status}).`)}>
        <Field label="Card" htmlFor="buy-card">
          <Select id="buy-card" value={sku} onChange={event => setSku(event.target.value)}>
            {data.buy_cards.map(item => <option key={item.sku} value={item.sku}>{`${item.title} · ${item.min_price} to ${item.max_price} ${item.currency}`}</option>)}
          </Select>
        </Field>
        <Field label={`Price${card ? ` (${card.currency})` : ""}`} htmlFor="buy-price">
          <Input id="buy-price" inputMode="decimal" value={price} onChange={event => setPrice(event.target.value)} />
        </Field>
        <Outcome error={form.error} done={form.done} />
        <Button type="submit" loading={state.isLoading} disabled={!sku}>Buy card</Button>
      </form>
    </Card>
  );
}

function WithdrawCard({ data }: { data: PrestmitSandboxOverview }) {
  const [withdraw, state] = usePrestmitSandboxWithdrawMutation();
  const [account, setAccount] = useState(data.bank_accounts[0]?.id ?? "");
  const [amount, setAmount] = useState("1000");
  const form = useSubmit(() => withdraw({ bank_account_id: account, amount: Number(amount) }).unwrap());
  return (
    <Card>
      <CardHeader title="4. Withdraw" description="A Naira withdrawal from the sandbox wallet, authorised with the account PIN (at least ₦1,000)." />
      <form className="grid gap-3 p-5 sm:p-6" onSubmit={event => form.submit(event, test => `Asked: Prestmit withdrawal ${test.provider_reference ?? "none"} (${test.status}).`)}>
        {data.bank_accounts.length ? (
          <Field label="Bank account" htmlFor="withdraw-account">
            <Select id="withdraw-account" value={account} onChange={event => setAccount(event.target.value)}>
              {data.bank_accounts.map(item => <option key={item.id} value={item.id}>{`${item.bank} ·${item.last4} · ${item.account_name}`}</option>)}
            </Select>
          </Field>
        ) : (
          <Notice tone="amber">Add a bank account to the sandbox account first.</Notice>
        )}
        <Field label="Amount (₦)" htmlFor="withdraw-amount">
          <Input id="withdraw-amount" inputMode="numeric" value={amount} onChange={event => setAmount(event.target.value)} />
        </Field>
        <Outcome error={form.error} done={form.done} />
        <Button type="submit" loading={state.isLoading} disabled={!account}>Withdraw</Button>
      </form>
    </Card>
  );
}

function BankAccountCard({ data }: { data: PrestmitSandboxOverview }) {
  const [add, state] = usePrestmitSandboxBankAccountMutation();
  const [bank, setBank] = useState(data.banks[0]?.id ?? "");
  const [number, setNumber] = useState("");
  const form = useSubmit(() => add({ bank_id: bank, account_number: number.trim() }).unwrap());
  return (
    <Card>
      <CardHeader title="Sandbox bank account" description="Adds a Naira bank account to Prestmit’s sandbox account, to withdraw to. Prestmit checks it with the bank." />
      <form className="grid gap-3 p-5 sm:p-6" onSubmit={event => form.submit(event, account => `Added: ${account.bank} ·${account.last4} (${account.account_name}).`)}>
        <Field label="Bank" htmlFor="bank-id">
          <Select id="bank-id" value={bank} onChange={event => setBank(event.target.value)}>
            {data.banks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
        </Field>
        <Field label="Account number (NUBAN)" htmlFor="bank-number">
          <Input id="bank-number" inputMode="numeric" maxLength={10} value={number} onChange={event => setNumber(event.target.value.replace(/\D/g, ""))} />
        </Field>
        <Outcome error={form.error} done={form.done} />
        <Button type="submit" variant="secondary" loading={state.isLoading} disabled={!bank || number.length !== 10}>Add bank account</Button>
      </form>
    </Card>
  );
}

function Outcome({ error, done }: { error: string | null; done: string | null }) {
  if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  if (done) return <p role="status" className="text-sm text-green-700">{done}</p>;
  return null;
}

function Runs({ data }: { data: PrestmitSandboxOverview }) {
  const [refresh, state] = usePrestmitSandboxRefreshMutation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prestmitSandboxReport(data.tests));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Card>
      <CardHeader
        title="Runs"
        description="Every run with Prestmit’s reference, its status and the webhooks Prestmit sent. Copy the report to send Prestmit."
        actions={<Button variant="secondary" icon={<Copy className="size-4" aria-hidden />} onClick={copy} disabled={!data.tests.length}>{copied ? "Copied" : "Copy report"}</Button>}
      />
      <DataTable
        caption="Prestmit sandbox runs"
        rows={data.tests}
        rowKey={row => row.id}
        empty="No runs yet."
        columns={[
          { key: "flow", header: "Flow", cell: row => <div className="space-y-0.5"><p className="font-semibold">{row.label}</p><p className="text-xs text-muted">{Object.entries(row.details).filter(([, value]) => value !== null && typeof value !== "object").map(([key, value]) => `${key.replaceAll("_", " ")} ${String(value)}`).join(" · ")}</p></div> },
          { key: "reference", header: "References", cell: row => <div className="space-y-0.5"><p className="font-mono text-xs">{row.provider_reference ?? "none"}</p><p className="break-all font-mono text-xs text-muted">{row.unique_identifier}</p></div> },
          { key: "status", header: "Status", cell: row => <div className="space-y-0.5"><StatusBadge status={tone(row.status)} label={row.status} />{row.note ? <p className="max-w-56 text-xs text-muted">{row.note}</p> : null}</div> },
          { key: "webhooks", header: "Webhooks", hideOnMobile: true, cell: row => (row.webhooks.length ? <ul className="space-y-0.5 text-xs">{row.webhooks.map(hook => <li key={hook.received_at + hook.event}><span className="font-mono">{hook.event}</span> <span className="text-muted">{formatRelative(hook.received_at)}</span></li>)}</ul> : <span className="text-xs text-muted">None yet</span>) },
          { key: "sent", header: "Sent", hideOnMobile: true, cell: row => <span title={formatDateTime(row.created_at)}>{formatRelative(row.created_at)}</span> },
          { key: "check", header: "", cell: row => <Button size="sm" variant="secondary" onClick={() => refresh(row.id)} loading={state.isLoading && state.originalArgs === row.id}>Check with Prestmit</Button> },
        ]}
      />
    </Card>
  );
}
