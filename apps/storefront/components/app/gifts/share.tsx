"use client";

import { useState } from "react";
import { Check, Copy, Download, MessageCircle } from "lucide-react";

const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold ring-1 ring-slate-200 bg-white hover:ring-slate-300";

/** Sharing a gift: copy its link, send it on WhatsApp, or save its card as a picture. */
export function GiftShare({ url, text }: { url: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  const path = new URL(url).pathname;
  return (
    <div className="grid gap-3">
      <p className="break-all rounded-xl bg-slate-50 px-3.5 py-3 font-mono text-sm text-slate-700">{url}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copy} className={button}>
          {copied ? <Check className="size-4 text-emerald-600" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          {copied ? "Copied" : "Copy link"}
        </button>
        <a href={`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`} target="_blank" rel="noopener noreferrer" className={button}>
          <MessageCircle className="size-4 text-emerald-600" aria-hidden="true" /> Send on WhatsApp
        </a>
        <a href={`${path}/card.png`} download="gift.png" className={button}>
          <Download className="size-4" aria-hidden="true" /> Download card
        </a>
      </div>
    </div>
  );
}
