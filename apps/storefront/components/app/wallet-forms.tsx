"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Banknote, FlaskConical, Landmark, Plus, Trash2, X } from "lucide-react";
import { formatFace, walletName, type StoreBankDepositOptions, type StorePaymentMethod, type StoreWallet, type StoreWalletCurrencyOption } from "@bitocard/api-client/storefront";
import { MoneyInput } from "@bitocard/ui/money-input";
import { FormMessage, Submit, TextField } from "@/components/store/account-forms";
import { CopyValue } from "@/components/store/vpn-access";
import { PaymentMethodHeading } from "@/components/store/payment-method-heading";
import type { FormState } from "@/lib/account-actions";
import { startBankDeposit } from "@/lib/bank-deposits";
import { bankAccountNeeds, type BankAccountNeeds } from "@/lib/bank-account";
import { addWallet, type ConversionState, convertWallets, openBankAccount, removeWallet, simulateDeposit, topUpWallet, validationBanks } from "@/lib/wallet";

/** The choice beside a payment gateway's methods that pays cash into, or transfers to, Golojan's bank account. */
const bankDepositChoice = "bank_deposit";

/**
 * Adding money: one amount, then how to pay, each way a choice the customer clicks (a gateway's methods, and where the
 * market takes them, a bank deposit). The chosen way's details show beneath it and the button says what happens next:
 * a gateway's payment page, or the account and reference to pay into.
 */
export function FundsForm({ currency, primary = true, methods, amount, sandbox, deposits }: { currency: string; primary?: boolean; methods: StorePaymentMethod[]; amount?: string; sandbox: boolean; deposits: StoreBankDepositOptions | null }) {
  const [topUpState, topUp, topUpPending] = useActionState<FormState, FormData>(topUpWallet, {});
  const [depositState, deposit, depositPending] = useActionState<FormState, FormData>(startBankDeposit, {});
  // No gateway open here (and not the sandbox): the bank deposit is the only way in.
  const gateways = methods.length > 0 || sandbox || !deposits;
  const [choice, setChoice] = useState(methods[0]?.id ?? (gateways ? "" : bankDepositChoice));
  const byDeposit = choice === bankDepositChoice;
  const state = byDeposit ? depositState : topUpState;
  const choices: Array<{ id: string; label: string; description: string; networks: string[] }> = [
    ...methods.map(method => ({ id: method.id, label: method.label, description: method.description, networks: method.networks })),
    ...(deposits ? [{ id: bankDepositChoice, label: "Bank deposit", description: "Cash at the bank, or a transfer, to our account", networks: [] }] : []),
  ];
  return (
    <form action={byDeposit ? deposit : topUp} className="space-y-4" aria-label="Add money to your wallet">
      <FormMessage state={state} />
      {primary && !byDeposit ? null : <input type="hidden" name="currency" value={currency} />}
      <input type="hidden" name="amount_currency" value={currency} />
      <TextField label="Amount" name="amount" currency={currency} required defaultValue={amount} state={state} hint="Spent only in this store. Wallet money cannot be withdrawn." />
      {choices.length ? (
        <fieldset>
          <legend className="text-sm font-semibold">Pay with</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {choices.map(item => (
              <label key={item.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 has-[:checked]:border-brand-500 has-[:checked]:bg-pink-50">
                <input type="radio" name="method" value={item.id} checked={choice === item.id} onChange={() => setChoice(item.id)} className="mt-1 accent-brand-500" />
                <span>
                  <PaymentMethodHeading id={item.id} label={item.label} />
                  <span className="block text-xs text-slate-500">{item.description}</span>
                  {item.networks.length ? (
                    <span className="mt-1.5 flex flex-wrap gap-1" aria-label={`Networks: ${item.networks.join(", ")}`}>
                      {item.networks.map(network => (
                        <span key={network} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {network}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : sandbox ? null : (
        <p className="text-sm text-slate-600">{primary ? "Card and mobile money top-ups are not open in your country yet." : `Top-ups of your ${walletName(currency)} are not open yet.`}</p>
      )}
      {byDeposit && deposits ? (
        <div className="space-y-3 rounded-2xl bg-slate-50 p-4">
          <p className="text-sm text-slate-600">Pay cash into our bank account, or transfer to it, with the reference we give you on the next screen. We add it to your wallet once it arrives, usually within a working day.</p>
          {deposits.accounts.length > 1 ? (
            <fieldset>
              <legend className="text-sm font-semibold">Pay into</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {deposits.accounts.map((account, index) => (
                  <label key={account.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 has-[:checked]:border-brand-500 has-[:checked]:bg-pink-50">
                    <input type="radio" name="account_id" value={account.id} defaultChecked={index === 0} className="mt-1 accent-brand-500" />
                    <span className="text-sm font-semibold">{account.bank_name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <input type="hidden" name="account_id" value={deposits.accounts[0]?.id ?? ""} />
          )}
        </div>
      ) : null}
      <Submit pending={byDeposit ? depositPending : topUpPending} className="w-full sm:w-auto">
        {byDeposit ? (
          <>
            <Banknote className="size-4" aria-hidden="true" /> Get the account details
          </>
        ) : (
          <>
            <Plus className="size-4" aria-hidden="true" /> {sandbox ? "Add test money" : "Continue to payment"}
          </>
        )}
      </Submit>
    </form>
  );
}

/** The latest date of birth allowed: 18 years ago today (YYYY-MM-DD). */
export function adultBirthDateMax(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
}

/** What opening an account number asks for here: the BVN (Nigeria), the date of birth and a Ghanaian phone (Ghana). */
export type { BankAccountNeeds } from "@/lib/bank-account";

/**
 * Opening the customer's own bank account number, in their name: Nigeria asks for the BVN (passed to the bank, kept
 * only as a fingerprint so one BVN opens one account), and where the wallet is funded only this way the date of birth
 * too (and in Ghana a Ghanaian phone).
 */
export function BankAccountForm({ needsBvn, needsBirthDate = false, needsPhone = false, needsBank = false, validation = null }: BankAccountNeeds) {
  const [state, action, pending] = useActionState<FormState, FormData>(openBankAccount, {});
  const [banks, setBanks] = useState<Array<{ code: string; name: string }> | null>(null);
  useEffect(() => {
    if (needsBank) void validationBanks().then(setBanks);
  }, [needsBank]);
  if (validation?.status === "checking") {
    return (
      <p role="status" className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
        <strong className="block">Paystack is checking your details</strong>
        Paystack is checking your BVN and bank account. Your account number appears here once they pass, usually within a few minutes. We will also tell you.
      </p>
    );
  }
  return (
    <form action={action} className="space-y-4" aria-label="Get a bank account number">
      {validation?.status === "failed" ? (
        <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-800">
          <strong className="block">Paystack could not validate your details</strong>
          {validation.reason} Check your BVN and bank account, then try again.
        </p>
      ) : null}
      <FormMessage state={state} />
      {needsBvn ? (
        <TextField label="BVN" name="bvn" inputMode="numeric" pattern="\d{11}" maxLength={11} required state={state} hint="The bank needs your BVN to open the account in your name. We pass it on and never keep it." />
      ) : null}
      {needsBank ? (
        <>
          <div className="space-y-1.5">
            <label htmlFor="bank-account-bank" className="block text-sm font-semibold text-navy-900">
              Bank of an account linked to your BVN
            </label>
            <select
              id="bank-account-bank"
              name="bank_code"
              required
              defaultValue=""
              aria-invalid={state.field === "bank_code" || undefined}
              aria-describedby="bank-account-bank-hint"
              className="min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[15px] text-navy-900 focus:border-navy-900 focus:ring-2 focus:ring-navy-900/15 aria-[invalid=true]:border-red-400"
            >
              <option value="" disabled>
                {banks ? "Choose your bank" : "Loading banks…"}
              </option>
              {(banks ?? []).map(bank => (
                <option key={bank.code} value={bank.code}>
                  {bank.name}
                </option>
              ))}
            </select>
            <p id="bank-account-bank-hint" className="text-xs text-slate-500">Paystack checks your BVN with an account in your name. Nothing is taken from it.</p>
          </div>
          <TextField label="Account number" name="account_number" inputMode="numeric" pattern="\d{10}" maxLength={10} required state={state} hint="The 10-digit number of that account." />
        </>
      ) : null}
      {needsBirthDate ? <TextField label="Date of birth" name="date_of_birth" type="date" max={adultBirthDateMax()} required state={state} hint="You must be 18 or older." /> : null}
      <TextField
        label={needsPhone ? "Ghanaian phone number" : "Phone number"}
        name="phone"
        type="tel"
        autoComplete="tel"
        required={needsPhone}
        state={state}
        hint={needsPhone ? "The bank opens the account with it, for example 024 123 4567." : "The account provider may need this. Leave blank to use the number on your profile."}
      />
      <Submit pending={pending} className="w-full sm:w-auto">
        <Landmark className="size-4" aria-hidden="true" /> Get my account number
      </Submit>
    </form>
  );
}

/** The bank account popup's ID: one popup, opened from the wallet card and from Add funds. */
const bankDialogId = "wallet-bank-account";

/** Opens the bank account popup (closing Add funds first, when it is asked from there). */
function openBankDialog(from?: HTMLDialogElement | null) {
  from?.close();
  (document.getElementById(bankDialogId) as HTMLDialogElement | null)?.showModal();
}

/** The link that opens the bank account popup: "Get a free account number". */
export function BankAccountLink({ tone = "dark", from }: { tone?: "dark" | "light"; from?: () => HTMLDialogElement | null }) {
  return (
    <button
      type="button"
      onClick={() => openBankDialog(from?.())}
      className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold underline-offset-2 hover:underline ${tone === "light" ? "text-pink-200 hover:text-white" : "text-brand-500"}`}
    >
      <Landmark className="size-4" aria-hidden="true" /> Get a free account number
    </button>
  );
}

/**
 * The customer's own bank account number: a popup with the BVN form where needed (Nigeria; passed to the bank, never
 * kept). Rendered once on the wallet page; `BankAccountLink` opens it.
 */
export function BankAccountDialog(needs: BankAccountNeeds) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <dialog
      ref={dialog}
      id={bankDialogId}
      aria-labelledby={`${bankDialogId}-title`}
      onClick={event => event.target === dialog.current && dialog.current?.close()}
      className="m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-3xl bg-white p-0 text-navy-900 shadow-2xl backdrop:bg-navy-900/50"
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
        <h2 id={`${bankDialogId}-title`} className="flex items-center gap-2 text-lg font-bold">
          <Landmark className="size-5" aria-hidden="true" /> Your own account number
        </h2>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className="grid size-11 place-items-center rounded-xl hover:bg-slate-50">
          <X className="size-6" aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-4 p-5">
        <p className="text-sm text-slate-600">A bank account number in your name, free. Transfer to it from any bank app and the money is added to your wallet once it arrives.</p>
        <BankAccountForm {...needs} />
      </div>
    </dialog>
  );
}

/**
 * "Add funds" beside the balance: a popup (native dialog: Escape and the backdrop close it, focus stays inside) to top
 * up by card or mobile money through a payment page. Where the market offers bank account numbers it also shows the
 * customer's (to transfer to), or the link to get one; where the market takes bank deposits (`bankDeposits`), paying
 * cash into, or transferring to, Golojan's own account, which finance credits once it arrives (the only way shown while
 * no gateway is on). Opens by itself when the customer came to top up for a purchase.
 */
/** `bonus`: the top-up bonus running now, as a sentence (bitocard.com only). */
export function AddFunds({ wallet, amount, open = false, bankDeposits = null, bonus = null }: { wallet: StoreWallet; amount?: string; open?: boolean; bankDeposits?: StoreBankDepositOptions | null; bonus?: string | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);
  const sandbox = wallet.mode === "test";
  const deposits = bankDeposits?.available && bankDeposits.currency === wallet.currency ? bankDeposits : null;
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand-500 px-3 text-sm font-semibold text-white hover:bg-brand-600"
      >
        <Plus className="size-4" aria-hidden="true" /> Add funds
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="add-funds-title"
        onClick={event => event.target === dialog.current && dialog.current?.close()}
        className="m-auto max-h-[90dvh] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-3xl bg-white p-0 text-navy-900 shadow-2xl backdrop:bg-navy-900/50"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-3">
          <h2 id="add-funds-title" className="text-lg font-bold">
            {wallet.wallets.length > 1 ? `Add to your ${walletName(wallet.currency)}` : "Add funds"}
          </h2>
          <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className="grid size-11 place-items-center rounded-xl hover:bg-slate-50">
            <X className="size-6" aria-hidden="true" />
          </button>
        </div>
        <div className="space-y-6 p-5">
          {bonus ? <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-100">{bonus}</p> : null}
          {wallet.static_account_only ? (
            <StaticAccountFunding wallet={wallet} />
          ) : (
            <FundsForm currency={wallet.currency} primary={wallet.wallets.find(item => item.currency === wallet.currency)?.primary ?? true} methods={wallet.top_up_methods} amount={amount} sandbox={sandbox} deposits={deposits} />
          )}
          {wallet.reserved_accounts_available && !wallet.static_account_only ? (
            <section aria-labelledby="add-bank" className="border-t border-slate-100 pt-5">
              <h3 id="add-bank" className="mb-1 flex items-center gap-2 font-semibold">
                <Landmark className="size-5" aria-hidden="true" /> Bank transfer
              </h3>
              {wallet.reserved_accounts.length ? (
                <>
                  <p className="mb-3 text-sm text-slate-600">Transfer to your account number from any bank app: the money is added to your wallet once it arrives.</p>
                  <ul className="space-y-3">
                    {wallet.reserved_accounts.map(account => (
                      <li key={account.id} className="rounded-2xl bg-slate-50 p-4">
                        <p className="font-display text-2xl font-extrabold tracking-wide">{account.account_number}</p>
                        <p className="text-sm text-slate-600">
                          {account.bank_name} · {account.account_name}
                        </p>
                        {sandbox ? (
                          <form action={simulateDeposit} className="mt-3 flex flex-wrap items-center gap-2">
                            <input type="hidden" name="id" value={account.id} />
                            <input type="hidden" name="amount_currency" value={wallet.currency} />
                            <MoneyInput name="amount" currency={wallet.currency} defaultValue="5000" aria-label="Test transfer amount" className="min-h-10 w-32 rounded-xl border border-slate-200 bg-white px-3" />
                            <button type="submit" className="min-h-10 rounded-xl bg-white px-3 font-semibold ring-1 ring-slate-200 hover:ring-slate-300 inline-flex items-center justify-center gap-2">
                              <FlaskConical className="size-4 shrink-0" aria-hidden="true" />Simulate a transfer
                            </button>
                          </form>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  <p className="mb-2 text-sm text-slate-600">Prefer to pay by bank transfer? Get an account number of your own, free.</p>
                  <BankAccountLink from={() => dialog.current} />
                </>
              )}
            </section>
          ) : null}
        </div>
      </dialog>
    </>
  );
}

/**
 * Where the wallet is funded only by bank transfer to the customer's own account number (Nigeria and Ghana): the bank
 * card to transfer to, or, until they have one, the form that opens it in their name.
 */
export function StaticAccountFunding({ wallet }: { wallet: StoreWallet }) {
  const sandbox = wallet.mode === "test";
  if (!wallet.reserved_accounts.length) {
    return (
      <section aria-labelledby="static-account" className="space-y-3">
        <h3 id="static-account" className="flex items-center gap-2 font-semibold">
          <Landmark className="size-5" aria-hidden="true" /> Get your own account number
        </h3>
        <p className="text-sm text-slate-600">
          Money is added to your {walletName(wallet.currency)} only by bank transfer to an account number in your name. Get yours free, then transfer to it from any bank app.
        </p>
        <BankAccountForm {...bankAccountNeeds(wallet)} />
      </section>
    );
  }
  return (
    <section aria-labelledby="static-account" className="space-y-3">
      <h3 id="static-account" className="flex items-center gap-2 font-semibold">
        <Landmark className="size-5" aria-hidden="true" /> Transfer to your account
      </h3>
      <p className="text-sm text-slate-600">Send any amount from your bank app. It is added to your wallet as soon as it arrives.</p>
      {wallet.reserved_accounts.map(account => (
        <div key={account.id} className="space-y-3 rounded-2xl bg-gradient-to-br from-navy-900 to-navy-700 p-5 text-white" aria-label={`${account.bank_name} account`}>
          <p className="text-sm font-semibold text-white/80">{account.bank_name}</p>
          <div className="rounded-xl bg-white p-3 text-navy-900">
            <CopyValue label="Account number" value={account.account_number} />
          </div>
          <p className="text-sm text-white/80">
            Account name: <span className="font-semibold text-white">{account.account_name}</span>
          </p>
          {sandbox ? (
            <form action={simulateDeposit} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="id" value={account.id} />
              <input type="hidden" name="amount_currency" value={wallet.currency} />
              <MoneyInput name="amount" currency={wallet.currency} defaultValue="5000" aria-label="Test transfer amount" className="min-h-10 w-32 rounded-xl border border-slate-200 bg-white px-3 text-navy-900" />
              <button type="submit" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-white px-3 font-semibold text-navy-900">
                <FlaskConical className="size-4 shrink-0" aria-hidden="true" />
                Simulate a transfer
              </button>
            </form>
          ) : null}
        </div>
      ))}
    </section>
  );
}

const dialogClass = "m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-3xl bg-white p-0 text-navy-900 shadow-2xl backdrop:bg-navy-900/50";

/** A dialog's header with its title and Close. */
function DialogHead({ id, title, onClose }: { id: string; title: React.ReactNode; onClose: () => void }) {
  return (
    <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-3">
      <h2 id={id} className="flex items-center gap-2 text-lg font-bold">
        {title}
      </h2>
      <button type="button" aria-label="Close" onClick={onClose} className="grid size-11 place-items-center rounded-xl hover:bg-slate-50">
        <X className="size-6" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Why a currency cannot be added yet, in words. */
const optionReason = (reason: string | null) => (reason === "rate_unavailable" ? "Paused just now" : "Not open yet");

/**
 * "Add wallet": a wallet in the currency of another market BitoCard opened for it. Each is topped up with that market's
 * own methods, and pays for anything at BitoCard's rate, shown before paying. Shown only while there is one to add.
 */
export function AddWallet({ options }: { options: StoreWalletCurrencyOption[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, action, pending] = useActionState<FormState, FormData>(addWallet, {});
  if (!options.length) return null;
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-brand-500 ring-1 ring-slate-200 hover:ring-slate-300">
        <Plus className="size-4" aria-hidden="true" /> Add wallet
      </button>
      <dialog ref={dialog} aria-labelledby="add-wallet-title" onClick={event => event.target === dialog.current && dialog.current?.close()} className={dialogClass}>
        <DialogHead id="add-wallet-title" title="Add a wallet" onClose={() => dialog.current?.close()} />
        <div className="space-y-4 p-5">
          <p className="text-sm text-slate-600">Hold money in another currency. Top it up with that country&apos;s payment methods, move money into it, and pay from it anywhere in the store. Like every wallet, it is spent only here and never withdrawn.</p>
          <FormMessage state={state} />
          <ul className="space-y-2">
            {options.map(option => (
              <li key={option.currency} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 p-3">
                <span className="min-w-0">
                  <span className="block font-semibold">{option.currency}</span>
                  <span className="block text-sm text-slate-500">{option.country_name}</span>
                </span>
                {option.available ? (
                  <form action={action}>
                    <input type="hidden" name="currency" value={option.currency} />
                    <Submit pending={pending}>Add</Submit>
                  </form>
                ) : (
                  <span className="text-sm text-slate-500">{optionReason(option.reason)}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </dialog>
    </>
  );
}

/** Removing the wallet shown: only an added one, only while it has nothing in it. */
export function RemoveWallet({ currency }: { currency: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(removeWallet, {});
  return (
    <form action={action} className="space-y-2">
      <FormMessage state={state} />
      <input type="hidden" name="currency" value={currency} />
      <button type="submit" disabled={pending} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-slate-600 hover:text-red-700 disabled:opacity-60">
        <Trash2 className="size-4" aria-hidden="true" /> Remove your {walletName(currency)}
      </button>
    </form>
  );
}

/**
 * "Move money" between the customer's wallets: the amount and the two wallets, then what arrives at BitoCard's rate
 * (shown first, `preview`), then Move, refused if the rate has moved against them since.
 */
export function MoveMoney({ wallet }: { wallet: StoreWallet }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, action, pending] = useActionState<ConversionState, FormData>(convertWallets, {});
  const others = wallet.wallets.filter(item => item.currency !== wallet.currency);
  const [to, setTo] = useState(others[0]?.currency ?? "");
  const [amount, setAmount] = useState("");
  // A quote stands only for what it was asked for; changing anything asks again.
  const [stale, setStale] = useState(false);
  const quote = state.quote && !stale ? state.quote : null;
  if (!others.length) return null;
  const balance = wallet.balance;
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()} className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-white/10 px-3 text-sm font-semibold text-white ring-1 ring-white/20 hover:bg-white/15">
        <ArrowLeftRight className="size-4" aria-hidden="true" /> Move money
      </button>
      <dialog ref={dialog} aria-labelledby="move-money-title" onClick={event => event.target === dialog.current && dialog.current?.close()} className={dialogClass}>
        <DialogHead id="move-money-title" title={<><ArrowLeftRight className="size-5" aria-hidden="true" /> Move money</>} onClose={() => dialog.current?.close()} />
        {state.done && !stale ? (
          <div className="space-y-4 p-5" role="status">
            <p className="font-semibold">Moved {formatFace(state.done.from.amount, state.done.from.currency)} to your {walletName(state.done.to.currency)}.</p>
            <p className="text-sm text-slate-600">{formatFace(state.done.to.amount, state.done.to.currency)} is there now.</p>
            <button type="button" onClick={() => { setStale(true); setAmount(""); dialog.current?.close(); }} className="inline-flex min-h-11 items-center rounded-xl bg-brand-500 px-4 font-semibold text-white hover:bg-brand-600">
              Done
            </button>
          </div>
        ) : (
          <form action={action} onChange={() => setStale(true)} onSubmit={() => setStale(false)} className="space-y-4 p-5">
            <FormMessage state={stale ? {} : state} />
            <input type="hidden" name="from" value={wallet.currency} />
            <p className="text-sm text-slate-600">From your {walletName(wallet.currency)}: {formatFace(balance, wallet.currency)} available.</p>
            <TextField label="Amount" name="amount" currency={wallet.currency} required value={amount} onValueChange={text => setAmount(text)} state={stale ? {} : state} />
            {/* Sent from state, not the select: React resets a form after its action, which puts a select back on its
                first option while the state (and what the quote was for) stays on the chosen wallet. */}
            <input type="hidden" name="to" value={to} />
            <label className="block">
              <span className="text-sm font-semibold">To</span>
              <select value={to} onChange={event => setTo(event.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3">
                {others.map(item => (
                  <option key={item.currency} value={item.currency}>
                    Your {walletName(item.currency)} ({formatFace(item.balance, item.currency)})
                  </option>
                ))}
              </select>
            </label>
            {quote ? (
              <div className="rounded-2xl bg-slate-50 p-4" aria-live="polite">
                <p className="text-sm text-slate-600">You get</p>
                <p className="font-display text-2xl font-extrabold">{formatFace(quote.to.amount, quote.to.currency)}</p>
                <p className="mt-1 text-xs text-slate-500">At our exchange rate, 1 {quote.from.currency} = {quote.rate} {quote.to.currency}. Spent only in this store; never withdrawn.</p>
                <input type="hidden" name="expected" value={quote.to.amount} />
              </div>
            ) : null}
            <Submit pending={pending} className="w-full sm:w-auto">
              {quote ? `Move ${formatFace(quote.from.amount, quote.from.currency)}` : "See what you get"}
            </Submit>
          </form>
        )}
      </dialog>
    </>
  );
}
