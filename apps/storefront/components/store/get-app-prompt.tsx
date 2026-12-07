"use client";

import { useEffect, useState } from "react";
import { Smartphone, X } from "lucide-react";
import type { AppDownload } from "@/lib/app-download";

/** Where "Continue on the web" is remembered on the device, and for how long the prompt then stays away. */
export const appPromptKey = "bc_app_prompt";
const quietDays = 7;

/**
 * Pages where the prompt never shows: payment pages returning (often inside the app's own in-app browser), the sign-in
 * handoff, an order's access page and the Get the app page itself.
 */
export function quietPage(pathname: string, search: string) {
  if (/^\/(checkout|handoff|get-app|a\/)/.test(pathname)) return true;
  const query = new URLSearchParams(search);
  return query.has("top_up") || query.has("checkout");
}

/** Whether "Continue on the web" was chosen within the last week. */
export function dismissedRecently(saved: string | null, now = Date.now()) {
  const at = Number(saved);
  return Number.isFinite(at) && at > 0 && now - at < quietDays * 24 * 3600 * 1000;
}

/**
 * bitocard.com on a phone: a card at the bottom of the screen sending the visitor to BitoCard's app on Google Play or
 * the App Store, or letting them carry on in the browser (remembered on the device for a week). Not a modal, so it
 * never stands in the way of the PIN or any other dialog.
 */
export function GetAppPrompt({ download }: { download: AppDownload | null }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!download || quietPage(window.location.pathname, window.location.search)) return;
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(appPromptKey);
    } catch {
      // Storage refused (private browsing): ask every visit.
    }
    if (dismissedRecently(saved)) return;
    const timer = window.setTimeout(() => setShow(true), 800);
    return () => window.clearTimeout(timer);
  }, [download]);

  if (!download || !show) return null;
  const later = () => {
    try {
      window.localStorage.setItem(appPromptKey, String(Date.now()));
    } catch {
      // Nothing to remember it in: it simply asks again next time.
    }
    setShow(false);
  };
  const store = download.platform === "ios" ? "the App Store" : "Google Play";
  return (
    <section
      aria-labelledby="get-app-title"
      className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-[60] mx-auto max-w-md rounded-3xl bg-navy-900 p-5 text-white shadow-2xl ring-1 ring-white/10"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand-500">
          <Smartphone className="size-6" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="get-app-title" className="font-display text-lg font-extrabold">
            BitoCard is better in the app
          </h2>
          <p className="mt-1 text-sm text-white/75">Faster top-ups, Face ID or fingerprint to pay, and alerts when your order arrives. Free on {store}.</p>
        </div>
        <button type="button" onClick={later} className="-mr-1 -mt-1 grid size-9 shrink-0 place-items-center rounded-full hover:bg-white/10" aria-label="Close">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={later} className="min-h-11 rounded-xl border border-white/20 px-3 text-sm font-semibold hover:bg-white/10">
          Continue on the web
        </button>
        <a href={download.url} rel="noopener" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-500 px-3 text-sm font-bold hover:bg-brand-600">
          Get the app
        </a>
      </div>
    </section>
  );
}
