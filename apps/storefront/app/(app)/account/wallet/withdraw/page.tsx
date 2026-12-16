import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, Gift, ShieldCheck } from "lucide-react";
import { formatCurrency } from "@bitocard/api-client/money";
import { AddTremendousForm, WithdrawForm } from "@/components/app/withdraw-forms";
import { currentCustomer } from "@/lib/customer";
import { myWithdrawals, removeWithdrawalAccount, resendWithdrawal, simulateWithdrawal, withdrawalAccounts, withdrawals } from "@/lib/withdrawals";

export const metadata: Metadata = { title: "Withdraw", robots: { index: false, follow: false } };

const card = "rounded-3xl bg-white p-5 ring-1 ring-slate-200/70";
const statusLabel = { pending: "On its way", processing: "On its way", paid: "Sent", failed: "Failed" } as const;

/** Why the customer cannot withdraw yet, with where to fix it. */
function Blocked({ code }: { code: string }) {
  if (code === "customer_verification_required") {
    return (
      <p className="text-sm text-slate-700">
        Verify your identity before withdrawing. <Link href="/account/verification" className="font-semibold text-brand-600 underline">Start the identity check</Link>
      </p>
    );
  }
  if (code === "email_not_verified") {
    return (
      <p className="text-sm text-slate-700">
        Confirm your email first. <Link href="/account/verify" className="font-semibold text-brand-600 underline">Enter the code we emailed you</Link>
      </p>
    );
  }
  return <p className="text-sm text-slate-700">Withdrawals are not open on your account right now.</p>;
}

/**
 * Withdrawing wallet money as a Tremendous reward emailed to the customer's own confirmed address, where they choose a
 * Visa card, a gift card or another option. Top-ups and sales can go once the payout hold has passed; bonuses, spin
 * rewards and refunds can only be spent.
 */
export default async function WithdrawPage() {
  const customer = await currentCustomer();
  if (!customer) redirect(`/signin?next=${encodeURIComponent("/account/wallet/withdraw")}`);
  const [summary, accounts, history] = await Promise.all([withdrawals(), withdrawalAccounts(), myWithdrawals()]);
  const account = accounts[0] ?? null;
  const sandbox = summary?.mode === "test";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/account/wallet" className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-slate-600 hover:text-navy-900 lg:hidden">
          <ChevronLeft className="size-4" aria-hidden="true" /> Wallet
        </Link>
        <h1 className="text-2xl font-extrabold">Withdraw</h1>
        <p className="mt-1 text-sm text-slate-600">
          Take money out of your wallet as a Tremendous reward, emailed to you. You then choose how to take it: a Visa card, a gift card or another option.
        </p>
      </div>

      {!summary ? (
        <section className={card}>
          <p className="text-slate-600" role="alert">
            Withdrawals cannot be shown right now. Try again shortly.
          </p>
        </section>
      ) : (
        <>
          {summary.blocked ? (
            <section className={card} aria-label="Before you withdraw">
              <Blocked code={summary.blocked} />
            </section>
          ) : null}

          <section className={card} aria-label="Where withdrawals go">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <Gift className="size-5 text-brand-600" aria-hidden="true" /> Tremendous
            </h2>
            {account ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm">
                  <p className="font-semibold">{account.detail}</p>
                  <p className="text-slate-600">{account.ready ? "Ready for withdrawals." : `Withdrawals start ${new Date(account.payouts_available_from).toUTCString().replace(":00 GMT", " UTC")}.`}</p>
                </div>
                <form action={removeWithdrawalAccount}>
                  <input type="hidden" name="id" value={account.id} />
                  <button type="submit" className="min-h-10 rounded-full px-4 text-sm font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50">
                    Remove
                  </button>
                </form>
              </div>
            ) : summary.blocked ? (
              <p className="mt-2 text-sm text-slate-600">You can add Tremendous once the step above is done.</p>
            ) : !summary.tremendous_available ? (
              <p className="mt-2 text-sm text-slate-600">Withdrawals through Tremendous are not available right now.</p>
            ) : (
              <div className="mt-3 space-y-3">
                <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
                  <li>Rewards go to {customer.email}, the email you sign in with.</li>
                  <li>For your security, withdrawals start 24 hours after you add it, and we email you.</li>
                </ul>
                <AddTremendousForm />
              </div>
            )}
          </section>

          <section className="space-y-4" aria-label="Your wallets">
            {summary.wallets.map(wallet => (
              <div key={wallet.currency} className={card}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-lg font-bold">{wallet.currency === "USD" ? "US dollars" : `${wallet.currency} wallet`}</h2>
                  <p className="text-sm text-slate-600">Balance {formatCurrency(wallet.balance, wallet.currency)}</p>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-slate-500">Can withdraw now</dt>
                    <dd className="text-xl font-extrabold">{formatCurrency(wallet.available, wallet.currency)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{`Waiting for the ${summary.hold_days}-day hold`}</dt>
                    <dd className="text-xl font-extrabold text-slate-500">{formatCurrency(wallet.waiting, wallet.currency)}</dd>
                  </div>
                </dl>
                {account?.ready && !summary.blocked && wallet.tremendous && wallet.available > 0 ? (
                  <div className="mt-4 border-t border-slate-100 pt-4">
                    <WithdrawForm wallet={wallet} accountId={account.id} />
                  </div>
                ) : null}
              </div>
            ))}
            <p className="flex items-start gap-2 text-xs text-slate-500">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {`Top-ups and sales can be withdrawn ${summary.hold_days} days after they arrive. Bonuses, spin rewards and refunds can only be spent, and they are spent first.`}
            </p>
          </section>

          <section className={card} aria-label="Your withdrawals">
            <h2 className="text-lg font-bold">Your withdrawals</h2>
            {history.length ? (
              <ul className="mt-3 divide-y divide-slate-100">
                {history.map(item => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div>
                      <p className="font-semibold">{formatCurrency(item.amount, item.currency)}</p>
                      <p className="text-slate-500">{new Date(item.created_at).toUTCString().replace(":00 GMT", " UTC")}</p>
                      {item.failure_reason ? <p className="text-red-700">{item.failure_reason}</p> : null}
                      {item.status === "paid" && item.delivery_label ? <p className={item.delivery_status === "FAILED" ? "text-red-700" : "text-slate-500"}>{item.delivery_label}</p> : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold">{statusLabel[item.status]}</span>
                      {item.can_resend ? (
                        <form action={resendWithdrawal}>
                          <input type="hidden" name="id" value={item.id} />
                          <button type="submit" className="rounded-full bg-pink-600 px-3 py-1 text-xs font-semibold text-white hover:bg-pink-700">
                            Send the email again
                          </button>
                        </form>
                      ) : null}
                      {sandbox && (item.status === "pending" || item.status === "processing") ? (
                        <form action={simulateWithdrawal} className="flex gap-1">
                          <input type="hidden" name="id" value={item.id} />
                          <button type="submit" name="outcome" value="paid" className="rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-slate-200">
                            Simulate sent
                          </button>
                          <button type="submit" name="outcome" value="failed" className="rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-slate-200">
                            Simulate failed
                          </button>
                        </form>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-slate-600">No withdrawals yet.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
