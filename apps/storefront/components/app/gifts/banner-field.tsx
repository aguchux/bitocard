"use client";

import { useRef, useState } from "react";
import { ImagePlus, LoaderCircle, X } from "lucide-react";
import { bannerImage, bannerSize } from "@/lib/gift-banner";

/**
 * Send a gift's optional banner: a picture (an event, an idea, a promotion) shown behind the gift's card. Scaled down (never cut)
 * in the browser, uploaded at once through this site, then sent with the gift as `background_id`.
 */
export function BannerField({ onChange }: { onChange?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [banner, setBanner] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.set("file", await bannerImage(file), "banner.jpg");
      const res = await fetch("/api/gifts/backgrounds", { method: "POST", body: form });
      const body = (await res.json().catch(() => null)) as { id?: string; url?: string; error?: { message?: string } } | null;
      if (!res.ok || !body?.id || !body.url) throw new Error(body?.error?.message ?? "The banner could not be added. Try another picture.");
      setBanner({ id: body.id, url: body.url });
      onChange?.();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The banner could not be added. Try another picture.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="grid gap-1">
      <span className="text-sm font-semibold">Banner (optional)</span>
      <input type="hidden" name="background_id" value={banner?.id ?? ""} />
      {banner ? (
        <div className="relative overflow-hidden rounded-2xl ring-1 ring-slate-200">
          {/* eslint-disable-next-line @next/next/no-img-element -- the sender's own upload, shown as stored */}
          <img src={banner.url} alt="Your banner" className="aspect-[1200/630] w-full bg-slate-100 object-contain" />
          <button
            type="button"
            onClick={() => {
              setBanner(null);
              onChange?.();
            }}
            className="absolute right-2 top-2 inline-flex min-h-10 items-center gap-1 rounded-full bg-white/90 px-3 text-sm font-semibold text-navy-900 shadow hover:bg-white"
          >
            <X className="size-4" aria-hidden="true" /> Remove
          </button>
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="flex aspect-[1200/630] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 text-sm font-semibold text-slate-600 hover:border-brand-400 hover:text-navy-900 disabled:opacity-60">
          {busy ? <LoaderCircle className="size-6 animate-spin" aria-hidden="true" /> : <ImagePlus className="size-6" aria-hidden="true" />}
          {busy ? "Adding your banner…" : "Add a picture behind the gift card"}
        </button>
      )}
      <input ref={input} type="file" accept="image/jpeg,image/png" className="sr-only" tabIndex={-1} aria-label="Choose a banner picture" onChange={event => void choose(event.target.files?.[0])} />
      <span className="text-xs text-slate-500">
        Promote an event or an idea. Best {bannerSize.width} × {bannerSize.height} pixels (JPEG or PNG); the whole picture is shown, made smaller here to keep the card quick to share. Anyone with the gift&apos;s link sees it.
      </span>
      {error ? (
        <span role="alert" className="text-sm text-red-700">
          {error}
        </span>
      ) : null}
    </div>
  );
}
