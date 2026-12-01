"use client";

import { useState } from "react";
import { Button, errorMessage, Input, Notice } from "@bitocard/admin-ui";
import { type Country, useUpdateCountryMutation } from "@bitocard/api-client/admin";
import { currencyDigits, currencySymbol, formatMoneyInput, parseMoney } from "@bitocard/api-client/money";

/** Spin and win's wheel has 10 slots, each set per market. */
export const slotCount = 10;

/** What remounts a market's wheel form when its saved slots or total change. */
export const wheelKey = (country: Country) => `${country.code}:${(country.spin_slots ?? []).join(",")}:${country.spin_total_minor ?? ""}`;

/** What a minor amount is typed as ("50", "12.50"): no sign, no grouping beyond the field's own. */
const typed = (minor: number, currency: string) => {
  const digits = currencyDigits(currency);
  return formatMoneyInput((minor / 10 ** digits).toFixed(digits).replace(/\.0+$/, ""), digits);
};

/**
 * What the slots and total typed say: the minor amounts to save, or why they cannot be saved. All 10 slots, or none
 * (which closes Spin and win in the market); the total at least the smallest slot.
 */
export function readWheel(slots: string[], total: string, currency: string): { slots: number[]; total: number | null } | { error: string } {
  const filled = slots.filter(value => value.trim() !== "");
  if (!filled.length && !total.trim()) return { slots: [], total: null };
  if (filled.length !== slotCount) return { error: `Fill in all ${slotCount} slots, or clear them all to close Spin and win here.` };
  const amounts = slots.map(value => parseMoney(value, currency));
  if (amounts.some(amount => amount === null || amount < 1)) return { error: "Each slot must be an amount above zero." };
  const cap = parseMoney(total, currency);
  if (cap === null || cap < 1) return { error: "Set what each customer can win in all." };
  const smallest = Math.min(...(amounts as number[]));
  if (cap < smallest) return { error: "What each customer can win in all must be at least the smallest slot." };
  return { slots: amounts as number[], total: cap };
}

/**
 * A market's wheel on Storefront > Spin and win: its 10 slots and what each customer can win in all, in its own
 * currency. Give it a `key` of the saved values (`wheelKey`), so a save brings them back into the form.
 */
export function SpinWheelSlots({ country, editable }: { country: Country; editable: boolean }) {
  const currency = country.currency;
  const digits = currencyDigits(currency);
  const saved = country.spin_slots ?? [];
  const savedTotal = country.spin_total_minor ?? null;
  const fromSaved = () => ({
    slots: Array.from({ length: slotCount }, (_, i) => (saved[i] !== undefined ? typed(saved[i], currency) : "")),
    total: savedTotal ? typed(savedTotal, currency) : "",
  });
  const [form, setForm] = useState(fromSaved);
  const [problem, setProblem] = useState<string | null>(null);
  const [update, state] = useUpdateCountryMutation();
  const open = saved.length === slotCount && savedTotal !== null;
  const changed = JSON.stringify(form) !== JSON.stringify(fromSaved());
  const symbol = currencySymbol(currency);

  const save = async () => {
    const wheel = readWheel(form.slots, form.total, currency);
    if ("error" in wheel) return setProblem(wheel.error);
    setProblem(null);
    await update({ code: country.code, spin_slots: wheel.slots, spin_total_minor: wheel.total }).unwrap().catch(() => undefined);
  };

  return (
    <div className="sm:col-span-full">
      <p className="text-xs font-semibold text-muted">
        Wheel slots in {currency} {open ? null : <span className="font-normal text-amber-700">· not set, so Spin and win is closed in {country.name}</span>}
      </p>
      <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {form.slots.map((value, index) => (
          <div key={index} className="relative">
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-xs text-muted">
              {index + 1}
            </span>
            <Input
              aria-label={`Slot ${index + 1} in ${country.name}`}
              inputMode="decimal"
              className="pl-6 text-right tabular-nums"
              placeholder={`${symbol}0`}
              value={value}
              disabled={!editable}
              onChange={event => setForm(current => ({ ...current, slots: current.slots.map((slot, i) => (i === index ? formatMoneyInput(event.target.value, digits) : slot)) }))}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-muted">
          Each customer wins up to ({symbol})
          <Input
            inputMode="decimal"
            className="mt-1 w-40 text-right tabular-nums"
            value={form.total}
            disabled={!editable}
            onChange={event => setForm(current => ({ ...current, total: formatMoneyInput(event.target.value, digits) }))}
          />
        </label>
        {editable ? (
          <Button size="sm" disabled={!changed || state.isLoading} onClick={save}>
            {state.isLoading ? "Saving…" : "Save wheel"}
          </Button>
        ) : null}
      </div>
      {problem || state.error ? (
        <div className="mt-2">
          <Notice tone="red">{problem ?? errorMessage(state.error)}</Notice>
        </div>
      ) : null}
    </div>
  );
}
