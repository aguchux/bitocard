"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * A modal that suits the screen (`sheet` in globals.css): pulled up from the bottom on phones, the full width of the
 * screen, and a dialog in the middle of the screen from tablets up. Used for the transaction PIN and for confirming a
 * price before paying.
 */
export const sheetClass =
  "sheet fixed inset-x-0 bottom-0 top-auto z-[70] mx-auto mb-0 max-h-[92vh] w-full max-w-[34rem] overflow-y-auto rounded-t-3xl bg-white p-0 pb-[env(safe-area-inset-bottom)] text-navy-900 shadow-2xl backdrop:bg-navy-950/80 sm:inset-0 sm:my-auto sm:h-fit sm:max-h-[85vh] sm:w-[min(92vw,34rem)] sm:rounded-3xl sm:pb-0";

/**
 * A sheet shown while `open`. Closing it (the close button, Escape or a tap outside) calls `onClose`. Placed inside a
 * form, its buttons still submit that form, so a price can be confirmed and paid from it.
 */
export function Sheet({ open, onClose, title, icon, children }: { open: boolean; onClose: () => void; title: string; icon?: ReactNode; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal?.();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog ref={dialog} aria-labelledby={titleId} className={sheetClass} onClose={onClose} onClick={event => event.target === dialog.current && dialog.current?.close()}>
      <div className="p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            {icon ? <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-pink-50 text-brand-500">{icon}</span> : null}
            <h2 id={titleId} className="font-display text-xl font-extrabold">
              {title}
            </h2>
          </div>
          <button type="button" onClick={() => dialog.current?.close()} className="grid size-11 shrink-0 place-items-center rounded-full bg-slate-100 hover:bg-slate-200" aria-label="Close">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </dialog>
  );
}
