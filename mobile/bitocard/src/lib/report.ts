import * as WebBrowser from 'expo-web-browser';

import { api } from '@/lib/api';
import { apiUrl } from '@/lib/config';
import type { ReportPeriod } from '@/lib/types';

export const reportPeriods: { key: ReportPeriod; label: string }[] = [
  { key: 'all', label: 'All time' },
  { key: '12m', label: '12 months' },
  { key: '90d', label: '90 days' },
  { key: '30d', label: '30 days' },
];

/**
 * Opens the report's PDF in the phone's browser, where it can be saved or shared. The browser cannot send the session,
 * so the API gives a five-minute link tied to this session and period (`POST /v1/store/account/report/links`).
 */
export async function openReportPdf(period: ReportPeriod) {
  const link = await api<{ path: string }>('/v1/store/account/report/links', { body: { period } });
  await WebBrowser.openBrowserAsync(`${apiUrl.replace(/\/+$/, '')}${link.path}`);
}

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A chart bucket in words: "14 Dec" for a day, "Dec 2026" for a month. */
export function bucketLabel(key: string, bucket: 'day' | 'month'): string {
  const [year, month, day] = key.split('-');
  const name = months[Number(month) - 1] ?? month;
  return bucket === 'day' ? `${Number(day)} ${name}` : `${name} ${year}`;
}

/** A share in basis points as a whole percentage, or a dash. */
export const percent = (bps: number | null) => (bps === null ? '—' : `${Math.round(bps / 100)}%`);
