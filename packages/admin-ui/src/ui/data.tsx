'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '../format';
import { EmptyState, ErrorState, RefreshFailed } from './status';
import { Skeleton } from './primitives';

const iconTones = {
  pink: 'bg-brand-50 text-brand-600',
  blue: 'bg-blue-50 text-blue-600',
  violet: 'bg-violet-50 text-violet-600',
  green: 'bg-emerald-50 text-emerald-600',
  amber: 'bg-amber-50 text-amber-600',
} as const;

/** A headline number with its icon and trend, as on the dashboard. */
export function StatCard({ label, value, icon, tone = 'pink', footer, loading }: { label: string; value: ReactNode; icon: ReactNode; tone?: keyof typeof iconTones; footer?: ReactNode; loading?: boolean }) {
  return (
    <div className="flex min-w-0 items-start gap-4 rounded-2xl border border-line bg-white p-5 shadow-card">
      <span aria-hidden className={cn('grid size-12 shrink-0 place-items-center rounded-2xl [&>svg]:size-6', iconTones[tone])}>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-muted">{label}</p>
        {loading ? <Skeleton className="mt-2 h-8 w-32" /> : <div className="mt-1 truncate text-2xl font-extrabold tracking-tight text-ink">{value}</div>}
        {footer && !loading ? <div className="mt-1">{footer}</div> : null}
      </div>
    </div>
  );
}

export type Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  align?: 'left' | 'right';
  /** Hidden in the stacked mobile layout (secondary details). */
  hideOnMobile?: boolean;
  className?: string;
};

/** Every word and number in a row (nested objects too, a few levels down), for finding it by what was typed. */
export function rowSearchText(value: unknown, depth = 0): string {
  if (value === null || value === undefined || depth > 4) return '';
  if (typeof value === 'string') return value.includes('_') ? `${value} ${value.replace(/_/g, ' ')}` : value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (Array.isArray(value)) return value.map(item => rowSearchText(item, depth + 1)).join(' ');
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).map(item => rowSearchText(item, depth + 1)).join(' ');
  return '';
}

/** Whether a row's text holds every word typed (any order, any case). */
export function rowMatches(text: string, query: string) {
  const haystack = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every(word => haystack.includes(word));
}

/** Tables search themselves once they hold this many rows (or always, when the page searches the server). */
const searchFrom = 5;

/**
 * A search box: the icon inside on the left, a clear button, and Escape clears. Laid out on the right of the bar it sits
 * in (full width on phones).
 */
export function SearchBox({ value, onChange, label, placeholder, busy }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string; busy?: boolean }) {
  return (
    <label className="relative flex w-full items-center sm:w-72">
      <span className="sr-only">{label}</span>
      <Search className="pointer-events-none absolute left-3.5 size-4 text-subtle" aria-hidden />
      <input
        type="search"
        value={value}
        placeholder={placeholder ?? 'Search…'}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Escape' && value) {
            event.preventDefault();
            onChange('');
          }
        }}
        aria-busy={busy || undefined}
        className="min-h-10 w-full rounded-xl border border-line bg-white pr-10 pl-10 text-sm text-ink placeholder:text-subtle focus:border-brand-400 focus:ring-2 focus:ring-brand-100 [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button type="button" onClick={() => onChange('')} aria-label="Clear search" className="absolute right-1.5 grid size-8 place-items-center rounded-lg text-muted hover:bg-canvas hover:text-ink">
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </label>
  );
}

/** The value after it has stopped changing for `delay` milliseconds (what was typed, sent once the person pauses). */
export function useDebounced<V>(value: V, delay = 300): V {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * A table on wide screens and stacked cards on phones. Rows can link somewhere (whole row clickable via `onRowClick`).
 * Handles loading, error and empty states so every list behaves the same.
 *
 * Every table can be searched from a box at its top right. By itself it finds rows among those loaded, by every word and
 * number they hold (`searchText` to say what instead), and shows from five rows. A page that searches the server passes
 * `onSearch` (called once the person pauses typing; the table then shows what the page gives it) and the box is always
 * there. `searchable={false}` leaves it out (a page with its own search).
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  error,
  onRetry,
  empty = 'Nothing here yet.',
  onRowClick,
  onRowIntent,
  caption,
  searchable = true,
  onSearch,
  searchText,
  searchPlaceholder,
  searching,
  toolbar,
  initialSearch,
}: {
  columns: Array<Column<T>>;
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  empty?: string;
  onRowClick?: (row: T) => void;
  /**
   * The person is about to open a row (the pointer reached it, or it took focus): prefetch what its page needs.
   * Called once per row each time the table mounts.
   */
  onRowIntent?: (row: T) => void;
  caption?: string;
  /** False: no search box (the page has its own). */
  searchable?: boolean;
  /** The page searches the server: called with what was typed once the person pauses (an empty string clears it). */
  onSearch?: (query: string) => void;
  /** What a row is found by when the table searches the rows it holds (every word and number in it by default). */
  searchText?: (row: T) => string;
  searchPlaceholder?: string;
  /** The page's search is on its way (the box says so to screen readers). */
  searching?: boolean;
  /** Controls drawn on the left of the search bar (filters). */
  toolbar?: ReactNode;
  /** What the box starts with (a link that searches for something). */
  initialSearch?: string;
}) {
  const [query, setQuery] = useState(initialSearch ?? '');
  const settled = useDebounced(query, 300);
  const reported = useRef('');
  useEffect(() => {
    if (!onSearch) return;
    const next = settled.trim();
    if (next === reported.current) return;
    reported.current = next;
    onSearch(next);
  }, [settled, onSearch]);
  const words = query.trim();
  const shown = useMemo(() => {
    if (!rows || onSearch || !words) return rows;
    return rows.filter(row => rowMatches(searchText ? searchText(row) : rowSearchText(row), words));
  }, [rows, onSearch, words, searchText]);
  const withSearch = searchable && (Boolean(onSearch) || Boolean(words) || (rows?.length ?? 0) >= searchFrom);
  const bar =
    withSearch || toolbar ? (
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">{toolbar}</div>
        {withSearch ? <SearchBox value={query} onChange={setQuery} label={`Search ${caption ? caption.toLowerCase() : 'this list'}`} placeholder={searchPlaceholder} busy={searching} /> : null}
      </div>
    ) : null;
  const filtered = Boolean(words) && (Boolean(onSearch) ? settled.trim() === words : true);
  return (
    <>
      {bar}
      <TableBody
        columns={columns}
        rows={shown}
        rowKey={rowKey}
        loading={loading}
        error={error}
        onRetry={onRetry}
        empty={filtered ? `Nothing matches “${words}”.` : empty}
        onRowClick={onRowClick}
        onRowIntent={onRowIntent}
        caption={caption}
        onClear={filtered ? () => setQuery('') : undefined}
      />
      {words && !onSearch && rows && shown && shown.length > 0 && shown.length < rows.length ? (
        <p className="border-t border-line px-6 py-2.5 text-xs text-muted" aria-live="polite">{`${shown.length} of ${rows.length} shown`}</p>
      ) : null}
    </>
  );
}

function TableBody<T>({
  columns,
  rows,
  rowKey,
  loading,
  error,
  onRetry,
  empty = 'Nothing here yet.',
  onRowClick,
  onRowIntent,
  caption,
  onClear,
}: {
  columns: Array<Column<T>>;
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  empty?: string;
  onRowClick?: (row: T) => void;
  onRowIntent?: (row: T) => void;
  caption?: string;
  onClear?: () => void;
}) {
  // A plain set kept for the table's life (never rendered from), so a row's intent is reported once per mount.
  const [intended] = useState(() => new Set<string>());
  const intent = (row: T) => {
    if (!onRowIntent) return;
    const key = rowKey(row);
    if (intended.has(key)) return;
    intended.add(key);
    onRowIntent(row);
  };
  // Rows already shown win over a failed refresh: the error panel is only for when there are none to show.
  if (error && !rows?.length) return <ErrorState message={error} onRetry={onRetry} />;
  if (loading && !rows) {
    return (
      <div className="space-y-3 p-5" aria-busy="true" aria-label="Loading">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </div>
    );
  }
  if (!rows?.length) {
    return (
      <EmptyState title={empty}>
        {onClear ? (
          <button type="button" onClick={onClear} className="font-semibold text-brand-600 hover:underline">
            Clear the search
          </button>
        ) : null}
      </EmptyState>
    );
  }
  type RowProps = { onClick?: () => void; onKeyDown?: (event: React.KeyboardEvent) => void; onPointerEnter?: () => void; onFocus?: () => void; tabIndex?: number; role?: 'link'; className?: string };
  const clickable = onRowClick
    ? (row: T): RowProps => ({
        onPointerEnter: () => intent(row),
        onFocus: () => intent(row),
        onClick: () => onRowClick(row),
        onKeyDown: (event: React.KeyboardEvent) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onRowClick(row);
          }
        },
        tabIndex: 0,
        role: 'link' as const,
        className: 'cursor-pointer hover:bg-canvas focus-visible:bg-canvas',
      })
    : (): RowProps => ({});

  return (
    <>
      {error ? (
        <div className="px-5 pt-4">
          <RefreshFailed message={error} onRetry={onRetry} />
        </div>
      ) : null}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[640px] text-left text-sm">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr className="bg-canvas text-xs font-semibold text-muted">
              {columns.map(column => (
                <th key={column.key} scope="col" className={cn('px-4 py-3 first:pl-6 last:pr-6', column.align === 'right' && 'text-right', column.className)}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map(row => {
              const props = clickable(row);
              return (
                <tr key={rowKey(row)} {...props} className={cn('transition-colors', props.className)}>
                  {columns.map(column => (
                    <td key={column.key} className={cn('px-4 py-3.5 align-middle first:pl-6 last:pr-6', column.align === 'right' && 'text-right', column.className)}>
                      {column.cell(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-line md:hidden" aria-label={caption}>
        {rows.map(row => {
          const props = clickable(row);
          return (
            <li key={rowKey(row)} {...props} className={cn('space-y-1.5 px-5 py-4', props.className)}>
              {columns
                .filter(column => !column.hideOnMobile)
                .map((column, index) => (
                  <div key={column.key} className={cn('flex items-center justify-between gap-3 text-sm', index === 0 && 'font-semibold')}>
                    {index > 0 ? <span className="text-xs text-muted">{column.header}</span> : null}
                    <span className={cn('min-w-0', index > 0 && 'text-right')}>{column.cell(row)}</span>
                  </div>
                ))}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Cursor pagination: "Load more" while the API says there is more. */
export function LoadMore({ hasMore, loading, onClick }: { hasMore?: boolean; loading?: boolean; onClick: () => void }) {
  if (!hasMore) return null;
  return (
    <div className="flex justify-center border-t border-line p-4">
      <button type="button" onClick={onClick} disabled={loading} className="min-h-10 rounded-xl px-4 text-sm font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-60">
        {loading ? 'Loading…' : 'Load more'}
      </button>
    </div>
  );
}

/**
 * BitoCard's standard tabs, with buttons (the page keeps the selected value): each tab on a grey line, the selected one
 * on a pink line in ink, as the storefront's `UnderlineTabs`. The row slides sideways where it does not fit (smooth
 * scrolling, no scroll bar, never the page) and slides the selected tab into view. `pills` (a segmented control, for a
 * short choice such as a period) is drawn so from `sm` up; on phones it is the same underlined row, so every
 * dashboard's tabs look alike on a phone.
 */
export function Tabs<V extends string>({ value, onChange, items, variant = 'underline', label }: { value: V; onChange: (value: V) => void; items: Array<{ value: V; label: string; count?: number }>; variant?: 'underline' | 'pills'; label: string }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroller = row.current;
    const selected = scroller?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!scroller || !selected || scroller.scrollWidth <= scroller.clientWidth) return;
    const left = selected.offsetLeft - (scroller.clientWidth - selected.clientWidth) / 2;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo?.({ left: Math.max(0, left), behavior: reduce ? 'auto' : 'smooth' });
  }, [value]);
  const pills = variant === 'pills';
  return (
    // Scrolls sideways on narrow screens, never vertically. The row is positioned, so offsetLeft is a tab's place in it.
    <div
      ref={row}
      role="tablist"
      aria-label={label}
      className={cn(
        'relative flex overflow-x-auto overflow-y-hidden overscroll-x-contain scroll-smooth [scrollbar-width:none] motion-reduce:scroll-auto [&::-webkit-scrollbar]:hidden',
        pills && 'sm:gap-1 sm:rounded-lg sm:border sm:border-line sm:bg-white sm:p-1',
      )}
    >
      {items.map(item => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            role="tab"
            type="button"
            aria-selected={selected}
            onClick={() => onChange(item.value)}
            className={cn(
              'inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3.5 text-sm font-semibold whitespace-nowrap transition-colors',
              selected ? 'border-brand-500 text-ink' : 'border-line text-muted hover:border-muted/40 hover:text-ink',
              pills && cn('sm:min-h-10 sm:rounded-md sm:border-b-0 sm:px-4', selected ? 'sm:bg-brand-500 sm:text-white' : 'sm:hover:bg-canvas'),
            )}
          >
            {item.label}
            {item.count !== undefined ? <span className={cn('rounded-full bg-canvas px-1.5 text-xs', selected && pills && 'sm:bg-white/25')}>{item.count}</span> : null}
          </button>
        );
      })}
      {/* The grey line runs on past the last tab. */}
      <span aria-hidden="true" className={cn('min-w-4 flex-1 border-b-2 border-line', pills && 'sm:hidden')} />
    </div>
  );
}

/**
 * A modal built on the native <dialog>: focus moves inside, Escape closes, the page behind is inert.
 * The parent controls `open`.
 */
/** `size="full"` fills the screen (a 1rem margin) for choices that need room to be seen at once, such as templates. */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "default",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** `sheet`: pulled up from the bottom edge on phones, centred from tablets up. */
  size?: "default" | "full" | "sheet";
}) {
  const full = size === "full";
  const sheet = size === "sheet";
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal?.();
    if (!open && dialog.open) dialog.close?.();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onClose={onClose}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      data-size={size}
      className={
        full
          ? "m-auto h-[calc(100dvh-2rem)] max-h-none w-[calc(100vw-2rem)] max-w-none rounded-2xl border border-line bg-white p-0 text-ink shadow-xl"
          : sheet
            ? "mx-0 mb-0 mt-auto max-h-[92dvh] w-full max-w-none rounded-t-3xl border-t border-line bg-white p-0 text-ink shadow-xl sm:m-auto sm:max-h-[88vh] sm:w-[min(36rem,calc(100vw-2rem))] sm:rounded-2xl sm:border"
            : "m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-line bg-white p-0 text-ink shadow-xl"
      }
    >
      {open ? (
        <div className={full ? "flex h-full flex-col" : sheet ? "flex max-h-[92dvh] flex-col sm:max-h-[88vh]" : "flex max-h-[85vh] flex-col"}>
          {sheet ? <div className="mx-auto mt-2.5 h-1.5 w-11 shrink-0 rounded-full bg-line sm:hidden" aria-hidden /> : null}
          <div className={`flex items-start justify-between gap-4 border-b border-line px-6 ${sheet ? "pb-4 pt-3 sm:pt-4" : "py-4"}`}>
            <div>
              <h2 id="dialog-title" className="text-lg font-bold">
                {title}
              </h2>
              {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-lg text-muted hover:bg-canvas">
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div className={full || sheet ? "min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5" : "overflow-y-auto px-6 py-5"}>{children}</div>
          {footer ? (
            <div className={sheet ? "flex gap-2 border-t border-line px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] *:flex-1 sm:justify-end sm:pb-4 sm:*:flex-none" : "flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4"}>{footer}</div>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
