import { useCallback, useRef, useState } from 'react';

import { newIdempotencyKey } from '@/lib/api';
import { keepKey } from '@/lib/money';
import { authoriseTransaction } from '@/lib/transaction-pin';

/** Confirming a purchase or anything taking money out (or showing codes): see `authoriseTransaction`. */
export const confirmOnPhone = (reason: string) => authoriseTransaction(reason);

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
