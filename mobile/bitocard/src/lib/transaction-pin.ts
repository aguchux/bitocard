import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

import { readLockMinutes, type LockMinutes } from '@/lib/app-lock';

const key = 'bitocard_transaction_pin_v1';
let activePin: string | null = null;

export const activeTransactionPin = () => activePin;
export const setActiveTransactionPin = (pin: string | null) => {
  activePin = pin;
};

/** Kept behind the phone's own lock; a phone without one cannot keep it (the PIN is then typed each time). */
export async function rememberTransactionPin(pin: string) {
  activePin = pin;
  try {
    await SecureStore.setItemAsync(key, pin, { keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY });
  } catch {
    // No screen lock: nothing is kept.
  }
}

export async function forgetTransactionPin() {
  activePin = null;
  await SecureStore.deleteItemAsync(key).catch(() => undefined);
}

export const savedTransactionPin = () => SecureStore.getItemAsync(key).catch(() => null);

/** Face, fingerprint, or the device passcode. Any native error or an unsecured device fails closed. */
export async function authenticateDevice(reason: string) {
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE) return false;
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: reason,
      fallbackLabel: 'Use device passcode',
      cancelLabel: 'Use transaction PIN',
      disableDeviceFallback: false,
      biometricsSecurityLevel: 'strong',
    });
    return result.success;
  } catch {
    return false;
  }
}

/** Whether the phone has a screen lock (a passcode, pattern or PIN, with or without Face ID or a fingerprint). */
export async function phoneLocked() {
  try {
    return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
  } catch {
    return false;
  }
}

const lockMinutesKey = 'bitocard.lock_minutes';
const lastSeenKey = 'bitocard.last_seen';

export const savedLockMinutes = async () => readLockMinutes(await SecureStore.getItemAsync(lockMinutesKey).catch(() => null));
export async function chooseLockMinutes(minutes: LockMinutes) {
  await SecureStore.setItemAsync(lockMinutesKey, String(minutes)).catch(() => undefined);
}

/** When the customer last used the unlocked app, kept so reopening it soon after closing needs no unlocking. */
export async function lastSeen() {
  const value = Number(await SecureStore.getItemAsync(lastSeenKey).catch(() => null));
  return Number.isFinite(value) && value > 0 ? value : null;
}
export const markSeen = (at: number | null) => (at ? SecureStore.setItemAsync(lastSeenKey, String(at)) : SecureStore.deleteItemAsync(lastSeenKey)).catch(() => undefined);

/**
 * The PIN sheet pulled up from the bottom (drawn by the app lock): the phone's lock first where it keeps the PIN
 * (`device`), else the PIN typed and checked with BitoCard. Resolves the PIN, or null when the customer cancels.
 */
export type PinAsk = { reason: string; device: boolean };
type PinPrompt = (ask: PinAsk) => Promise<string | null>;
let pinPrompt: PinPrompt | null = null;
export const setPinPrompt = (prompt: PinPrompt | null) => {
  pinPrompt = prompt;
};
export const askForPin = (reason: string, device = false) => (pinPrompt ? pinPrompt({ reason, device }) : Promise.resolve(null));

/** The setup steps in the same sheet (the emailed code, then the PIN twice); true once the PIN is set. */
type SetupPrompt = (reason: string) => Promise<boolean>;
let setupPrompt: SetupPrompt | null = null;
export const setPinSetupPrompt = (prompt: SetupPrompt | null) => {
  setupPrompt = prompt;
};
export const askToSetPin = (reason: string) => (setupPrompt ? setupPrompt(reason) : Promise.resolve(false));

/**
 * Authorising a purchase or anything taking money out, the way the phone allows. With a screen lock keeping the PIN,
 * the phone's own lock (Face ID, the fingerprint, its passcode or pattern) and the PIN is never asked; cancelling that
 * pulls up the PIN sheet, which offers the phone's lock again. Without one, the sheet asks for the PIN. It fails closed;
 * the server checks the PIN either way.
 */
export async function authoriseTransaction(reason: string) {
  const saved = (await phoneLocked()) ? await savedTransactionPin() : null;
  if (saved && (await authenticateDevice(reason))) {
    setActiveTransactionPin(saved);
    return true;
  }
  const pin = await askForPin(reason, Boolean(saved));
  if (!pin) return false;
  setActiveTransactionPin(pin);
  return true;
}

/** The API's refusals for the PIN, and what the app does about each. */
export const pinRefusals = ['transaction_pin_required', 'transaction_pin_incorrect', 'transaction_pin_setup_required'] as const;

/**
 * After the API refused a request for the PIN: sets one up (none yet), asks for it again (the one sent was wrong: the
 * kept one is forgotten, so it is typed), or authorises as for any money step. True when the request may be sent again.
 */
export async function recoverPin(code: string, reason = 'Confirm with your transaction PIN') {
  if (code === 'transaction_pin_setup_required') return askToSetPin('Create your transaction PIN to continue');
  if (code === 'transaction_pin_incorrect') {
    await forgetTransactionPin();
    const pin = await askForPin(reason, false);
    if (!pin) return false;
    setActiveTransactionPin(pin);
    return true;
  }
  return authoriseTransaction(reason);
}
