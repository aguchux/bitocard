/**
 * When BitoCard locks itself: after `lockAfter` minutes without a touch, or that long after it was left (sent to the
 * background or closed). Coming back sooner opens it as it was, so the customer is not asked every time. Free of React
 * Native, so it runs under `node --test`.
 */

/** The minutes the customer can choose in Settings; two unless they choose otherwise. */
export const lockChoices = [1, 2, 5, 10] as const;
export type LockMinutes = (typeof lockChoices)[number];
export const defaultLockMinutes: LockMinutes = 2;

export const readLockMinutes = (value: string | null | undefined): LockMinutes => {
  const minutes = Number(value);
  return (lockChoices as readonly number[]).includes(minutes) ? (minutes as LockMinutes) : defaultLockMinutes;
};

/** Locked once `minutes` have passed since `since` (the last touch, or when the app was left); never seen is locked. */
export function lockDue(since: number | null | undefined, now: number, minutes: number) {
  if (!since || !Number.isFinite(since) || since > now) return true;
  return now - since >= minutes * 60_000;
}

/**
 * How the app and money steps are confirmed: the phone's own lock (Face ID, fingerprint or its passcode) when the phone
 * has one and BitoCard's PIN is kept behind it; else BitoCard's PIN, typed in.
 */
export const unlockMethod = (phoneLocked: boolean, pinKept: boolean): 'device' | 'pin' => (phoneLocked && pinKept ? 'device' : 'pin');
