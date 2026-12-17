"use client";

import { Badge, type Tone } from "@bitocard/admin-ui";
import { type AdminCard, adminCardStateLabel } from "@bitocard/api-client/admin";

/** One badge for a virtual card: where it stands, and who froze it. */
export function CardState({ card }: { card: Pick<AdminCard, "status" | "frozen_by"> }) {
  const tone: Tone =
    card.status === "active" ? "green" : card.status === "frozen" ? (card.frozen_by === "bitocard" ? "red" : "amber") : card.status === "creating" || card.status === "terminating" ? "blue" : "grey";
  return <Badge tone={tone}>{adminCardStateLabel(card)}</Badge>;
}

/** The issuer's name for admins (BitoCard's own sandbox issuer included). */
export const issuerName = (code: string) =>
  code === "sandbox" ? "BitoCard sandbox" : code === "bitnob" ? "Bitnob" : code === "bitnob_sandbox" ? "Bitnob sandbox" : code === "kora" ? "Kora" : code === "kora_sandbox" ? "Kora sandbox" : code.charAt(0).toUpperCase() + code.slice(1);

/** Dollars typed in a form ("12.50") as US cents, or null when not a number of dollars. */
export function dollarsToCents(text: string): number | null {
  const clean = text.replace(/[,\s$]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/** US cents as a plain dollar figure for a form field ("12.5" → "12.50"). */
export const centsToDollars = (cents: number) => (cents / 100).toFixed(2);
