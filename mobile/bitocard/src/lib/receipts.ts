import * as WebBrowser from 'expo-web-browser';

import { api } from '@/lib/api';
import { apiUrl } from '@/lib/config';

export type ReceiptKind = 'orders' | 'top-ups' | 'bank-deposits';

/**
 * Opens a receipt PDF in the phone's browser, where it can be saved or shared. The browser cannot send the session,
 * so the API gives a five-minute link tied to this session (`POST /v1/store/receipts/links`) and the app opens it.
 */
export async function openReceipt(kind: ReceiptKind, id: string) {
  const link = await api<{ path: string }>('/v1/store/receipts/links', { body: { kind, id } });
  await WebBrowser.openBrowserAsync(`${apiUrl.replace(/\/+$/, '')}${link.path}`);
}
