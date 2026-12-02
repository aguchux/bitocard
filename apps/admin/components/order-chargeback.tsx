"use client";

import { useId, useState, type FormEvent } from "react";
import { Button, Dialog, errorMessage, Field, formatDateTime, formatMoney, Input, MoneyInput, Notice } from "@bitocard/admin-ui";
import { type AdminOrderDetail, useRecordChargebackMutation } from "@bitocard/api-client/admin";
import { parseMoney } from "@bitocard/api-client/money";

type Payment = AdminOrderDetail["chargeable_payments"][number];

const purposeLabel = (purpose: Payment["purpose"]) => (purpose === "checkout" ? "Paid at checkout" : "Wallet top-up");

/**
 * Finance records a chargeback from an order's page: the gateway's dispute names a payment, so the dialog lists the
 * payments this order's money came through (its checkout payment, or the buyer's recent top-ups when it was paid from
 * a wallet). Stripe's chargebacks arrive by themselves and are never listed.
 */
export function OrderChargeback({ open, onClose, payments }: { open: boolean; onClose: () => void; payments: Payment[] }) {
  const id = useId();
  const [record, state] = useRecordChargebackMutation();
  const choosable = payments.filter(payment => !payment.disputed);
  const [chosen, setChosen] = useState<string | null>(null);
  const [disputeId, setDisputeId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const payment = choosable.find(item => item.id === chosen) ?? (choosable.length === 1 ? choosable[0] : undefined);
  const minor = payment && amount.trim() ? parseMoney(amount, payment.currency) : undefined;
  const tooMuch = payment && typeof minor === "number" && minor > payment.amount;
  const valid = Boolean(payment) && disputeId.trim().length > 0 && reason.trim().length >= 5 && minor !== null && !tooMuch;

  const close = () => {
    setChosen(null);
    setDisputeId("");
    setAmount("");
    setReason("");
    state.reset();
    onClose();
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid || !payment) return;
    const done = await record({ payment_id: payment.id, provider_dispute_id: disputeId.trim(), reason: reason.trim(), ...(minor ? { amount: minor } : {}) })
      .unwrap()
      .catch(() => null);
    if (done) close();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Record a chargeback"
      description="For a chargeback shown in the gateway's dashboard. The amount is held from the reseller's wallet at once and their withdrawals wait until it is decided."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form={`${id}-form`} loading={state.isLoading} disabled={!valid}>
            Record chargeback
          </Button>
        </>
      }
    >
      <form id={`${id}-form`} onSubmit={submit} className="space-y-4" noValidate>
        {state.error ? <Notice tone="red">{errorMessage(state.error)}</Notice> : null}
        {choosable.length === 0 ? (
          <Notice tone="amber">
            {payments.length
              ? "Every payment behind this order already has a chargeback recorded."
              : "No payment into BitoCard's gateways is behind this order. Stripe's chargebacks are recorded by themselves; a reseller's own gateway is theirs to handle."}
          </Notice>
        ) : (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium text-navy-900">Which payment was disputed?</legend>
            {choosable.map(item => (
              <label key={item.id} className="flex cursor-pointer items-start gap-3 rounded-lg p-3 ring-1 ring-slate-200 has-checked:ring-2 has-checked:ring-brand-500">
                <input type="radio" name={`${id}-payment`} className="mt-1 size-4 accent-brand-500" checked={payment?.id === item.id} onChange={() => setChosen(item.id)} />
                <span className="min-w-0 text-sm">
                  <span className="block font-semibold text-navy-900">
                    {formatMoney(item.amount, item.currency)} · {item.gateway}
                  </span>
                  <span className="block text-slate-500">
                    {purposeLabel(item.purpose)}
                    {item.paid_at ? `, ${formatDateTime(item.paid_at)}` : ""} · <span className="break-all">{item.reference}</span>
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <Field label="Gateway dispute ID" htmlFor={`${id}-dispute`} hint="As the gateway shows it, so the dispute is recorded once.">
          <Input id={`${id}-dispute`} autoComplete="off" maxLength={200} value={disputeId} onChange={event => setDisputeId(event.target.value)} />
        </Field>
        <Field
          label="Disputed amount"
          htmlFor={`${id}-amount`}
          hint={payment ? `In ${payment.currency}, at most ${formatMoney(payment.amount, payment.currency)}. Leave empty for the whole payment.` : "Choose the payment first."}
          error={tooMuch ? "More than was paid." : undefined}
        >
          <MoneyInput id={`${id}-amount`} currency={payment?.currency ?? "USD"} disabled={!payment} value={amount} onValueChange={setAmount} />
        </Field>
        <Field label="Reason" htmlFor={`${id}-reason`} hint="Recorded in the activity log.">
          <Input id={`${id}-reason`} autoComplete="off" maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}
