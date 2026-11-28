import type { ReactNode } from "react";

/**
 * Placeholders shaped like the content on its way, shown by the routes' `loading.tsx` the moment a page is asked for:
 * the store's header, menus and the account app's rails stay where they are, and only the page's own part waits.
 * Each group is one "Loading" for screen readers (`role="status"`, its shapes hidden); the shapes pulse, and hold still
 * for reduced motion. Server components: no script.
 */

const card = "rounded-3xl bg-white p-5 ring-1 ring-slate-200/70";

export function Bone({ className = "" }: { className?: string }) {
  return <div className={`rounded-lg bg-slate-200/80 ${className}`} />;
}

export function SkeletonGroup({ label = "Loading", className = "", children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="animate-pulse space-y-4 motion-reduce:animate-none">
        {children}
      </div>
    </div>
  );
}

/** Rows of a list: an icon or logo, two lines, and a figure on the right (orders, deposits, transactions, tickets). */
export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-slate-200/70">
          <Bone className="size-11 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Bone className="h-4 w-3/5" />
            <Bone className="h-3 w-2/5" />
          </div>
          <Bone className="h-4 w-16 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/** Product or gift card tiles in a grid. */
export function SkeletonTiles({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="space-y-3 rounded-3xl bg-white p-3 ring-1 ring-slate-200/70">
          <Bone className="aspect-[600/374] w-full rounded-2xl" />
          <Bone className="h-4 w-3/4" />
          <Bone className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

/** A page heading with a line under it. */
export function SkeletonHeading() {
  return (
    <div className="space-y-2">
      <Bone className="h-7 w-48 max-w-full" />
      <Bone className="h-4 w-72 max-w-full" />
    </div>
  );
}

/** One thing in detail: its heading, a big figure, label and value lines, and the action under them (an order, a deposit). */
export function SkeletonDetail({ lines = 5 }: { lines?: number }) {
  return (
    <>
      <SkeletonHeading />
      <div className={`${card} space-y-4`}>
        <Bone className="h-9 w-40" />
        {Array.from({ length: lines }, (_, index) => (
          <div key={index} className="flex items-center justify-between gap-4">
            <Bone className="h-4 w-1/3" />
            <Bone className="h-4 w-1/4" />
          </div>
        ))}
      </div>
      <Bone className="h-12 w-full rounded-xl sm:w-56" />
    </>
  );
}

/** A wallet's balance card: the tabs, the amount, and its actions. */
export function SkeletonBalance() {
  return (
    <>
      <div className="flex gap-2">
        <Bone className="h-10 w-28 rounded-full" />
        <Bone className="h-10 w-28 rounded-full" />
      </div>
      <div className="space-y-4 rounded-3xl bg-slate-200/60 p-6">
        <Bone className="h-4 w-32 bg-slate-300/70" />
        <Bone className="h-10 w-56 max-w-full bg-slate-300/70" />
        <div className="flex flex-wrap gap-3">
          <Bone className="h-11 w-32 rounded-xl bg-slate-300/70" />
          <Bone className="h-11 w-32 rounded-xl bg-slate-300/70" />
        </div>
      </div>
    </>
  );
}

/** The account's home: figures, then the actions. */
export function SkeletonStats({ count = 3 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={`${card} space-y-3`}>
          <Bone className="size-10 rounded-xl" />
          <Bone className="h-3 w-1/3" />
          <Bone className="h-7 w-1/2" />
        </div>
      ))}
    </div>
  );
}

/** A product's page: its art beside the buy form. */
export function SkeletonProduct() {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
      <Bone className="aspect-[600/374] w-full rounded-3xl" />
      <div className={`${card} space-y-4`}>
        <Bone className="h-7 w-2/3" />
        <Bone className="h-4 w-1/2" />
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 4 }, (_, index) => (
            <Bone key={index} className="h-11 w-20 rounded-xl" />
          ))}
        </div>
        <Bone className="h-12 w-full rounded-xl" />
        <Bone className="h-12 w-full rounded-xl" />
      </div>
    </div>
  );
}
