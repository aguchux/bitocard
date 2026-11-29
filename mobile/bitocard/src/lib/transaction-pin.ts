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

/** Asks for the PIN on screen (drawn by the app lock), verified with BitoCard; null when the customer cancels. */
type PinPrompt = (reason: string) => Promise<string | null>;
let pinPrompt: PinPrompt | null = null;
export const setPinPrompt = (prompt: PinPrompt | null) => {
  pinPrompt = prompt;
};
export const askForPin = (reason: string) => (pinPrompt ? pinPrompt(reason) : Promise.resolve(null));
