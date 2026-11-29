import { useCallback, useRef, useState } from 'react';

import { unlockMethod } from '@/lib/app-lock';
import { newIdempotencyKey } from '@/lib/api';
import { keepKey } from '@/lib/money';
import { askForPin, authenticateDevice, phoneLocked, savedTransactionPin, setActiveTransactionPin } from '@/lib/transaction-pin';

/**
 * Confirming a money step (or showing codes) every time, the way the phone allows: with a screen lock, Face ID,
 * the fingerprint or the phone's passcode, which opens the PIN kept behind it; without one, BitoCard's PIN typed in
 * (`askForPin`, checked with BitoCard). It fails closed. The server checks the PIN either way.
 */
export async function confirmOnPhone(reason: string) {
  const saved = (await phoneLocked()) ? await savedTransactionPin() : null;
  if (unlockMethod(Boolean(saved), Boolean(saved)) === 'device') {
    if (!(await authenticateDevice(reason))) return false;
    setActiveTransactionPin(saved);
    return true;
  }
  const pin = await askForPin(reason);
  if (!pin) return false;
  setActiveTransactionPin(pin);
  return true;
}

/** A money step's Idempotency-Key: made once per attempt and kept until it succeeds or is refused (`keepKey`). */
export function useMoneyKey() {
  const key = useRef<string | null>(null);
  const [, redraw] = useState(0);
  const current = useCallback(() => (key.current ??= newIdempotencyKey()), []);
  const settle = useCallback((error?: unknown) => {
    if (error === undefined || !keepKey(error)) {
      key.current = null;
      redraw(value => value + 1);
    }
  }, []);
  return { current, settle };
}
