import { formatFace, type StoreCustomerReport } from "@bitocard/api-client/storefront";
import { bucketLabel } from "@/lib/report";

/**
 * What the customer spent on delivered orders per day or month, as bars drawn on the server (no script). The figures
 * are also listed for screen readers, which skip the drawing.
 */
export function SpendChart({ report }: { report: StoreCustomerReport }) {
  const points = report.series;
  const peak = Math.max(0, ...points.map(point => point.spent));
  const width = 600;
  const height = 160;
  const step = width / Math.max(points.length, 1);
  const bar = Math.max(2, step * 0.66);
  if (!peak) return <p className="py-10 text-center text-sm text-slate-500">Nothing delivered in this period yet.</p>;
  return (
    <figure>
      <svg viewBox={`0 0 ${width} ${height + 2}`} className="h-44 w-full" preserveAspectRatio="none" aria-hidden="true" data-testid="spend-chart">
        <line x1="0" x2={width} y1={height + 1} y2={height + 1} className="stroke-slate-200" strokeWidth="2" />
        {points.map((point, i) => {
          const h = (point.spent / peak) * (height - 6);
          return h > 0 ? <rect key={point.key} x={i * step + (step - bar) / 2} y={height - h} width={bar} height={h} rx={Math.min(4, bar / 3)} className="fill-brand-500" /> : null;
        })}
      </svg>
      <figcaption className="mt-2 flex justify-between text-xs text-slate-500" aria-hidden="true">
        <span>{bucketLabel(points[0]!.key, report.period.bucket)}</span>
        <span>Peak {formatFace(peak, report.currency)}</span>
        <span>{bucketLabel(points.at(-1)!.key, report.period.bucket)}</span>
      </figcaption>
      <ul className="sr-only">
        {points
          .filter(point => point.spent > 0)
          .map(point => (
            <li key={point.key}>
              {bucketLabel(point.key, report.period.bucket)}: {formatFace(point.spent, report.currency)}
            </li>
          ))}
      </ul>
    </figure>
  );
}

const outcomes = [
  { key: "successful", label: "Delivered", bar: "bg-emerald-500", dot: "bg-emerald-500" },
  { key: "in_progress", label: "On the way", bar: "bg-amber-400", dot: "bg-amber-400" },
  { key: "refunded", label: "Refunded", bar: "bg-slate-400", dot: "bg-slate-400" },
  { key: "failed", label: "Failed", bar: "bg-rose-500", dot: "bg-rose-500" },
] as const;

/** Every order of the period in one bar, split by how it ended, with the counts beneath. */
export function OutcomeBar({ orders }: { orders: StoreCustomerReport["orders"] }) {
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
        {orders.total
          ? outcomes.map(outcome => (orders[outcome.key] ? <span key={outcome.key} className={outcome.bar} style={{ width: `${(orders[outcome.key] / orders.total) * 100}%` }} /> : null))
          : null}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        {outcomes.map(outcome => (
          <li key={outcome.key} className="flex items-center gap-2">
            <span className={`size-2.5 shrink-0 rounded-full ${outcome.dot}`} aria-hidden="true" />
            <span className="text-slate-600">{outcome.label}</span>
            <span className="ml-auto font-bold text-navy-900 sm:ml-0">{orders[outcome.key]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Each category's share of what was spent, as bars. */
export function CategoryBars({ report }: { report: StoreCustomerReport }) {
  const top = Math.max(1, ...report.categories.map(category => category.amount));
  if (!report.categories.length) return <p className="text-sm text-slate-500">Nothing delivered in this period yet.</p>;
  return (
    <ul className="space-y-3">
      {report.categories.map(category => (
        <li key={category.category}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-semibold text-navy-900">{category.label}</span>
            <span className="text-slate-600">
              {category.count} · <span className="font-semibold text-navy-900">{formatFace(category.amount, category.currency)}</span>
            </span>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-slate-100" aria-hidden="true">
            <div className="h-2 rounded-full bg-navy-900" style={{ width: `${Math.max(3, (category.amount / top) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
