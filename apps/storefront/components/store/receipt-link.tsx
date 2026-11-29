import { Download, FileText } from "lucide-react";
import { receiptHref, type ReceiptKind } from "@/lib/receipts";

/**
 * Downloads a receipt PDF through this site's own `/api/receipts/…` (a plain link, never prefetched). `button` for an
 * order's page; `compact` beside a row (the icon, with the words for screen readers and on wider screens).
 */
export function ReceiptLink({ kind, id, label = "Download receipt", variant = "button" }: { kind: ReceiptKind; id: string; label?: string; variant?: "button" | "compact" }) {
  const href = receiptHref(kind, id);
  if (variant === "compact") {
    return (
      <a href={href} download className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-brand-600 hover:bg-brand-50 hover:text-brand-700">
        <FileText className="size-4" aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">{label}</span>
      </a>
    );
  }
  return (
    <a href={href} download className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 font-semibold text-navy-900 ring-1 ring-slate-200 hover:ring-slate-300">
      <Download className="size-4" aria-hidden="true" /> {label}
    </a>
  );
}
