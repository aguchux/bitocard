import type { CSSProperties } from "react";
import { token } from "@/lib/spin";
import styles from "./spin.module.css";

/** A small money token in the currency's sign (decorative: the amount is always written beside it). */
export function DollarToken({ size = "md", currency = "USD" }: { size?: "sm" | "md"; currency?: string }) {
  const coin = token(currency);
  return (
    <span aria-hidden="true" className={`${styles.coin} ${size === "sm" ? "size-6 text-[11px]" : "size-10 text-sm"}`} style={{ "--coin": coin.colour } as CSSProperties}>
      {coin.glyph}
    </span>
  );
}
