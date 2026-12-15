/**
 * The customer's report (`/account/report`): which period, where its figures and PDF come from, and how its chart's
 * buckets read. Safe in client bundles.
 */
import { storeReportPeriods, type StoreReportPeriod } from "@bitocard/api-client/storefront";

export const reportPeriodKeys = storeReportPeriods.map(period => period.key);

/** The period asked for in the address, else all time. */
export function reportPeriod(raw: string | string[] | undefined): StoreReportPeriod {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return reportPeriodKeys.includes(value as StoreReportPeriod) ? (value as StoreReportPeriod) : "all";
}

export const reportApiPath = (period: StoreReportPeriod) => `/v1/store/account/report?period=${period}`;
export const reportPdfApiPath = (period: StoreReportPeriod) => `/v1/store/account/report/pdf?period=${period}`;
/** This site's own download, which reads the PDF with the customer's session. */
export const reportPdfHref = (period: StoreReportPeriod) => `/api/report?period=${period}`;
export const reportHref = (period: StoreReportPeriod) => (period === "all" ? "/account/report" : `/account/report?period=${period}`);

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A chart bucket in words: "14 Dec" for a day, "Dec 2026" for a month. */
export function bucketLabel(key: string, bucket: "day" | "month"): string {
  const [year, month, day] = key.split("-");
  const name = months[Number(month) - 1] ?? month;
  return bucket === "day" ? `${Number(day)} ${name}` : `${name} ${year}`;
}

/** A share in basis points as a whole percentage, or a dash. */
export const percent = (bps: number | null) => (bps === null ? "—" : `${Math.round(bps / 100)}%`);
