'use client';

import type { ReactNode } from 'react';
import { AlertTriangle, ArrowRight, type LucideIcon } from 'lucide-react';
import { AppLink } from '../shell/session';
import { cn, formatNumber } from '../format';
import { Card, CardHeader } from './primitives';

/**
 * The dashboards' building blocks, shared by the admin app's home and Seller HQ's: an area card with See more, ranked
 * bars, what needs attention, and Africa as a tile map.
 */

/** A link to the page with everything behind a number. */
export function SeeMore({ href, label = 'See more' }: { href: string; label?: string }) {
  return (
    <AppLink href={href} className="inline-flex items-center gap-1 text-sm font-semibold text-blue-600 hover:underline">
      {label} <ArrowRight className="size-4" aria-hidden />
    </AppLink>
  );
}

export type GlanceRow = { label: string; value: number | string; href?: string; tone?: 'red' | 'amber' | 'green' | 'muted' };

const toneText: Record<NonNullable<GlanceRow['tone']>, string> = { red: 'text-red-600', amber: 'text-amber-600', green: 'text-emerald-600', muted: 'text-muted' };

/** One area of a dashboard: its numbers as rows, each linking where it can, and a See more to the area's page. */
export function GlanceCard({ title, icon: Icon, href, rows, children, className, description }: { title: string; icon: LucideIcon; href?: string; rows?: GlanceRow[]; children?: ReactNode; className?: string; description?: ReactNode }) {
  return (
    <Card className={cn('flex flex-col', className)}>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Icon className="size-5 text-brand-600" aria-hidden />
            {title}
          </span>
        }
        description={description}
        actions={href ? <SeeMore href={href} /> : undefined}
      />
      {rows?.length ? (
        <dl className="divide-y divide-line px-5 pb-2 sm:px-6">
          {rows.map(row => {
            const positive = typeof row.value === 'number' ? row.value > 0 : true;
            const value = <span className={cn('font-semibold tabular-nums', positive && row.tone ? toneText[row.tone] : 'text-ink')}>{typeof row.value === 'number' ? formatNumber(row.value) : row.value}</span>;
            return (
              <div key={row.label} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <dt className="text-muted">{row.label}</dt>
                <dd>
                  {row.href ? (
                    <AppLink href={row.href} className="hover:underline">
                      {value}
                    </AppLink>
                  ) : (
                    value
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}
      {children ? <div className="px-5 pb-5 sm:px-6">{children}</div> : null}
    </Card>
  );
}

/** Horizontal bars for a ranked list (categories, products, countries). `display` replaces the number shown. */
export function Bars({ items, empty }: { items: Array<{ label: string; value: number; href?: string; display?: string }>; empty: string }) {
  const max = Math.max(1, ...items.map(item => item.value));
  if (!items.length) return <p className="py-4 text-center text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-2.5">
      {items.map(item => {
        const label = <span className="truncate">{item.label}</span>;
        return (
          <li key={item.label} className="text-sm">
            <div className="flex items-center justify-between gap-3">
              {item.href ? (
                <AppLink href={item.href} className="min-w-0 truncate hover:underline">
                  {label}
                </AppLink>
              ) : (
                label
              )}
              <span className="shrink-0 font-semibold tabular-nums">{item.display ?? formatNumber(item.value)}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-slate-100">
              <div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.max(3, (item.value / max) * 100)}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export type AttentionItem = { key: string; label: string; count: number; href: string; tone: 'red' | 'amber' | 'blue' };

const attentionTone: Record<AttentionItem['tone'], string> = {
  red: 'border-red-200 bg-red-50 text-red-900 hover:bg-red-100',
  amber: 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100',
  blue: 'border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100',
};

/** Everything waiting on the team, most urgent first; a calm line when all is clear. */
export function AttentionStrip({ items, clear = 'Nothing is waiting on the team right now.' }: { items: AttentionItem[]; clear?: string }) {
  const waiting = items.filter(item => item.count > 0);
  if (!waiting.length) {
    return (
      <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
        {clear}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-3" role="status" aria-label="Needs attention">
      {waiting.map(item => (
        <AppLink key={item.key} href={item.href} className={cn('inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 text-sm font-medium', attentionTone[item.tone])}>
          <AlertTriangle className="size-4" aria-hidden />
          <span className="font-bold">{formatNumber(item.count)}</span> {item.label}
          <ArrowRight className="size-4" aria-hidden />
        </AppLink>
      ))}
    </div>
  );
}

/**
 * Africa as a tile map: one square per country, placed roughly where it lies. BitoCard's markets are African, so the
 * rest of the world is listed beside it.
 */
export const africaTiles: Record<string, [number, number]> = {
  MA: [2, 0], DZ: [3, 0], TN: [4, 0], LY: [5, 0], EG: [6, 0],
  CV: [0, 1], MR: [1, 1], ML: [2, 1], NE: [3, 1], TD: [4, 1], SD: [5, 1], ER: [6, 1],
  SN: [0, 2], GM: [1, 2], BF: [2, 2], NG: [3, 2], CM: [4, 2], SS: [5, 2], ET: [6, 2], DJ: [7, 2],
  GW: [0, 3], GN: [1, 3], CI: [2, 3], GH: [3, 3], TG: [4, 3], CF: [5, 3], UG: [6, 3], SO: [7, 3],
  SL: [1, 4], LR: [2, 4], BJ: [3, 4], GQ: [4, 4], CD: [5, 4], RW: [6, 4], KE: [7, 4], SC: [8, 4],
  ST: [2, 5], GA: [3, 5], CG: [4, 5], BI: [5, 5], TZ: [6, 5],
  AO: [3, 6], ZM: [4, 6], MW: [5, 6], MZ: [6, 6], KM: [7, 6], MU: [8, 6],
  NA: [3, 7], BW: [4, 7], ZW: [5, 7], MG: [7, 7],
  ZA: [4, 8], LS: [5, 8], SZ: [6, 8],
};

const countryNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en-GB'], { type: 'region' }) : null;
/** A country's English name from its code (`WW`: anywhere). */
export const countryName = (code: string) => {
  if (code === 'WW') return 'Anywhere';
  try {
    return countryNames?.of(code) ?? code;
  } catch {
    return code;
  }
};

/** The tile map itself: each country shaded by its value, darker for more. */
export function AfricaTileMap({ values, noun, href }: { values: Map<string, number>; noun: string; href?: (code: string) => string | undefined }) {
  const value = (code: string) => values.get(code) ?? 0;
  const max = Math.max(1, ...Object.keys(africaTiles).map(value));
  const shade = (count: number) => {
    if (!count) return { background: '#f1f5f9', color: '#94a3b8' };
    const strength = 0.18 + 0.82 * Math.sqrt(count / max);
    return { background: `rgba(255, 35, 130, ${strength.toFixed(2)})`, color: strength > 0.55 ? '#fff' : '#070f4c' };
  };
  return (
    <div className="overflow-x-auto">
      <div role="img" aria-label={`Map of Africa: ${noun} per country`} className="grid min-w-[22rem] gap-1" style={{ gridTemplateColumns: 'repeat(9, minmax(0, 1fr))', gridTemplateRows: 'repeat(9, minmax(0, 1fr))' }}>
        {Object.entries(africaTiles).map(([code, [col, row]]) => {
          const count = value(code);
          const link = href?.(code);
          const inner = (
            <>
              <span>{code}</span>
              {count ? <span className="font-semibold tabular-nums">{count > 999 ? `${Math.round(count / 100) / 10}k` : count}</span> : null}
            </>
          );
          const cell = 'flex size-full flex-col items-center justify-center text-[10px] font-bold leading-tight';
          const title = `${countryName(code)}: ${formatNumber(count)} ${noun}`;
          return (
            <div key={code} className="aspect-square rounded-md transition hover:ring-2 hover:ring-navy-900" style={{ gridColumn: col + 1, gridRow: row + 1, ...shade(count) }}>
              {link ? (
                <AppLink href={link} title={title} className={cell}>
                  {inner}
                </AppLink>
              ) : (
                <span title={title} className={cell}>
                  {inner}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-muted">Each square is a country, placed roughly where it lies; darker means more {noun}.</p>
    </div>
  );
}
