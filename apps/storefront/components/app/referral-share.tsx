"use client";

import { useState, useSyncExternalStore } from "react";
import { AtSign, Check, Copy, Mail, MessageCircle, Send, Share2, ThumbsUp } from "lucide-react";
import { shareTargets, type ShareTarget } from "@/lib/referral-links";

const icons: Record<ShareTarget["key"], typeof Copy> = { whatsapp: MessageCircle, facebook: ThumbsUp, x: AtSign, telegram: Send, email: Mail };

const noChange = () => () => undefined;

/** Copies a value, saying so for a moment. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
      className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-navy-900 px-4 text-sm font-semibold text-white hover:bg-navy-800"
    >
      {copied ? <Check className="size-4 shrink-0" aria-hidden="true" /> : <Copy className="size-4 shrink-0" aria-hidden="true" />}
      {copied ? "Copied" : label}
    </button>
  );
}

/** The customer's link and code, each with Copy, then where to share it (and the phone's own share sheet where there is one). */
export function ReferralShare({ link, code, text }: { link: string; code: string; text: string }) {
  // The phone's own share sheet, where the browser has one (never on the server).
  const canShare = useSyncExternalStore(noChange, () => typeof navigator.share === "function", () => false);
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-sm font-semibold text-navy-900">Your link</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 truncate rounded-xl bg-slate-50 px-3.5 py-3 font-mono text-sm text-navy-900 ring-1 ring-slate-200">{link}</p>
          <CopyButton value={link} label="Copy link" />
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-semibold text-navy-900">Your code</p>
        <div className="flex items-center gap-2">
          <p className="rounded-xl bg-slate-50 px-3.5 py-3 font-mono text-lg font-bold tracking-widest text-navy-900 ring-1 ring-slate-200">{code}</p>
          <CopyButton value={code} label="Copy code" />
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-semibold text-navy-900">Share it</p>
        <div className="flex flex-wrap gap-2">
          {canShare ? (
            <button
              type="button"
              onClick={() => navigator.share({ title: "Join me on BitoCard", text, url: link }).catch(() => undefined)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"
            >
              <Share2 className="size-4 shrink-0" aria-hidden="true" /> Share
            </button>
          ) : null}
          {shareTargets(text, link).map(target => {
            const Icon = icons[target.key];
            return (
              <a
                key={target.key}
                href={target.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-navy-900 ring-1 ring-slate-200 hover:ring-slate-300"
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" /> {target.label}
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
