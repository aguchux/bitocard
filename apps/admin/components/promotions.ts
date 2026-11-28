import type { PromotionSettings } from "@bitocard/api-client/admin";

/** Dollars as typed ("2.50") to US cents, or null when it is not an amount. */
export const toCents = (value: string) => {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  return Math.round(Number(trimmed) * 100);
};
export const dollars = (cents: number) => (cents / 100).toFixed(2);
/** An ISO time as a `datetime-local` value (the admin's own time zone). */
export const localInput = (iso: string | null) => {
  if (!iso) return "";
  const at = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
};
export const isoOf = (local: string) => (local ? new Date(local).toISOString() : null);

/** Where the top-up bonus stands now. */
export function topUpState(top: PromotionSettings["top_up"], now = Date.now()) {
  if (!top.enabled || top.percent <= 0) return { label: "Off", tone: "grey" as const };
  if (top.running) return { label: "Running", tone: "green" as const };
  if (top.ends_at && new Date(top.ends_at).getTime() <= now) return { label: "Ended", tone: "red" as const };
  if (top.starts_at && new Date(top.starts_at).getTime() > now) return { label: "Scheduled", tone: "blue" as const };
  return { label: "Off", tone: "grey" as const };
}

