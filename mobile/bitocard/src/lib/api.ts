import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';

import { ApiError, appHeader, appTag, networkError, readResponse, request, sessionHeader, type RequestOptions } from '@/lib/api-core';
import { apiUrl, appVersion } from '@/lib/config';
import { readSession } from '@/lib/session';
import { activeTransactionPin, pinRefusals, recoverPin } from '@/lib/transaction-pin';

export { ApiError };

/** A new Idempotency-Key: a random UUID from the phone's secure random source. */
export const newIdempotencyKey = () => Crypto.randomUUID();

const app = appTag(Platform.OS === 'ios' ? 'ios' : 'android', appVersion);

/**
 * Calls BitoCard's API with the signed-in customer's session, if any, saying it is the app. No store is named, so the
 * API serves bitocard.com's own store: the same account, wallet and orders as on the website. A request refused for
 * the transaction PIN pulls up the PIN sheet (or its setup) and is sent once more, so no screen is left showing only
 * "Enter your transaction PIN".
 */
export async function api<T>(path: string, options: Omit<RequestOptions, 'session' | 'app'> & { transaction?: boolean } = {}): Promise<T> {
  const { transaction, ...requestOptions } = options;
  const session = await readSession();
  const send = (pin?: string) =>
    request<T>(fetch, apiUrl, path, { ...requestOptions, transactionPin: pin ?? requestOptions.transactionPin ?? (transaction ? activeTransactionPin() ?? undefined : undefined), session, app }, newIdempotencyKey);
  try {
    return await send();
  } catch (error) {
    // Checking a typed PIN is the sheet's own call: its refusal is shown there, never answered with another sheet.
    if (!(await pinRecovered(error, path, Boolean(requestOptions.transactionPin)))) throw error;
    // Refused before anything was done (the PIN is checked first), so the same Idempotency-Key is safe to send again.
    return send(activeTransactionPin() ?? undefined);
  }
}

async function pinRecovered(error: unknown, path: string, typed: boolean) {
  if (!(error instanceof ApiError) || !(pinRefusals as readonly string[]).includes(error.code ?? '')) return false;
  if (typed || path.startsWith('/v1/store/account/transaction-pin')) return false;
  return recoverPin(error.code!);
}

/** A multipart send (a gift card's photos): the session and the app's tag as for any call; the answer read the same way. */
export async function apiUpload<T>(path: string, form: FormData, idempotencyKey?: string, transaction = false): Promise<T> {
  const key = idempotencyKey ?? newIdempotencyKey();
  try {
    return await upload<T>(path, form, key, transaction);
  } catch (error) {
    if (!(await pinRecovered(error, path, false))) throw error;
    return upload<T>(path, form, key, true);
  }
}

async function upload<T>(path: string, form: FormData, idempotencyKey: string, transaction: boolean) {
  const session = await readSession();
  const headers: Record<string, string> = { Accept: 'application/json', [appHeader]: app, 'Idempotency-Key': idempotencyKey };
  if (session) headers[sessionHeader] = session;
  const pin = transaction ? activeTransactionPin() : null;
  if (pin) headers['BitoCard-Transaction-PIN'] = pin;
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, { method: 'POST', headers, body: form });
  } catch {
    throw networkError();
  }
  return readResponse<T>(response);
}
