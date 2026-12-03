'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { Check, Search, X } from 'lucide-react';
import { cn, errorMessage } from '../format';
import { Button, Input } from './primitives';
import { Notice } from './status';
import { useDebounced } from './data';

export type PersonLines = { title: string; detail?: string; where?: string };

/**
 * Finds someone as staff type (a customer, a reseller): the page's `useMatches` hook asks the API with what was typed
 * (two characters at least, after a short pause), the matches are listed to choose from, and the one chosen is shown with
 * Change. Used to open a ticket for someone who reached the team on WhatsApp or by phone.
 */
export function PersonSearch<M extends { id: string }>({
  label,
  placeholder,
  chosen,
  onChoose,
  useMatches,
  lines,
  icon,
  noun,
}: {
  label: string;
  placeholder: string;
  chosen: M | null;
  onChoose: (match: M | null) => void;
  /** A hook: asked with what was typed (or `skip` when there is nothing to look for yet). */
  useMatches: (words: string, skip: boolean) => { matches: M[] | undefined; loading: boolean; error: unknown };
  lines: (match: M) => PersonLines;
  icon?: (match: M) => ReactNode;
  /** What is looked for, in a sentence: "customer". */
  noun: string;
}) {
  const id = useId();
  const [words, setWords] = useState('');
  const settled = useDebounced(words.trim(), 250);
  const looking = settled.length >= 2 && !chosen;
  const found = useMatches(settled, !looking);
  const matches = looking ? (found.matches ?? []) : [];

  if (chosen) {
    const line = lines(chosen);
    return (
      <div className="flex items-start justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50/50 p-3">
        <div className="flex min-w-0 items-start gap-3">
          {icon ? <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-brand-600 [&>svg]:size-4">{icon(chosen)}</span> : null}
          <div className="min-w-0">
            <p className="font-semibold break-words text-ink">{line.title}</p>
            {line.detail ? <p className="text-sm break-words text-muted">{line.detail}</p> : null}
            {line.where ? <p className="text-xs text-subtle">{line.where}</p> : null}
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" icon={<X className="size-4" aria-hidden />} onClick={() => onChoose(null)}>
          Change
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label className="relative flex items-center" htmlFor={`${id}-find`}>
        <span className="sr-only">{label}</span>
        <Search className="pointer-events-none absolute left-3.5 size-4 text-subtle" aria-hidden />
        <Input
          id={`${id}-find`}
          type="search"
          autoComplete="off"
          placeholder={placeholder}
          value={words}
          onChange={event => setWords(event.target.value)}
          className="pl-10"
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={`${id}-matches`}
        />
      </label>
      {looking ? (
        found.loading && !matches.length ? (
          <p className="text-sm text-muted">Looking…</p>
        ) : found.error ? (
          <Notice tone="red">{errorMessage(found.error)}</Notice>
        ) : matches.length ? (
          <ul id={`${id}-matches`} role="listbox" aria-label={`Matching ${noun}s`} className="divide-y divide-line overflow-hidden rounded-xl border border-line">
            {matches.map(match => {
              const line = lines(match);
              return (
                <li key={match.id} role="option" aria-selected={false}>
                  <button type="button" onClick={() => onChoose(match)} className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-canvas focus-visible:bg-canvas">
                    {icon ? <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-canvas text-muted [&>svg]:size-4">{icon(match)}</span> : null}
                    <span className="min-w-0">
                      <span className="block font-semibold break-words text-ink">{line.title}</span>
                      {line.detail ? <span className="block text-sm break-words text-muted">{line.detail}</span> : null}
                      {line.where ? <span className="block text-xs text-subtle">{line.where}</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted">{`No ${noun} matches “${settled}”.`}</p>
        )
      ) : (
        <p className="text-xs text-subtle">Type at least two characters.</p>
      )}
    </div>
  );
}

export type TaggablePerson = { id: string; name: string | null; email: string; roles?: string[] };

const personName = (person: TaggablePerson) => person.name || person.email;

/**
 * Tag people on a ticket: everyone on the team, filtered as you type, ticked to tag (each is told). Those tagged are shown
 * first as chips that untag with a click.
 */
export function PeoplePicker({ people, value, onChange, label = 'Tag people', roleLabel, me }: { people: TaggablePerson[]; value: string[]; onChange: (ids: string[]) => void; label?: string; roleLabel?: (role: string) => string; me?: string | null }) {
  const id = useId();
  const [words, setWords] = useState('');
  const chosen = value.map(item => people.find(person => person.id === item) ?? { id: item, name: 'Someone no longer on the team', email: '' });
  const shown = useMemo(() => {
    const query = words.trim().toLowerCase();
    return people.filter(person => !query || `${person.name ?? ''} ${person.email} ${(person.roles ?? []).join(' ')}`.toLowerCase().includes(query));
  }, [people, words]);
  const toggle = (personId: string) => onChange(value.includes(personId) ? value.filter(item => item !== personId) : [...value, personId]);

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold text-ink">{label}</legend>
      {chosen.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Tagged">
          {chosen.map(person => (
            <li key={person.id}>
              <button type="button" onClick={() => toggle(person.id)} aria-label={`Untag ${personName(person)}`} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-brand-50 px-2.5 text-xs font-semibold text-brand-700 hover:bg-brand-100">
                {personName(person)}
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {people.length > 6 ? (
        <label className="relative flex items-center" htmlFor={`${id}-filter`}>
          <span className="sr-only">Find someone to tag</span>
          <Search className="pointer-events-none absolute left-3 size-4 text-subtle" aria-hidden />
          <Input id={`${id}-filter`} type="search" autoComplete="off" placeholder="Find someone" value={words} onChange={event => setWords(event.target.value)} className="min-h-10 pl-9" />
        </label>
      ) : null}
      <div className="max-h-56 space-y-0.5 overflow-y-auto overscroll-contain rounded-lg">
        {shown.map(person => {
          const on = value.includes(person.id);
          return (
            <label key={person.id} className={cn('flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-canvas', on && 'bg-brand-50/50')}>
              <input type="checkbox" className="size-4 accent-brand-500" checked={on} onChange={() => toggle(person.id)} aria-label={personName(person)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">
                  {personName(person)}
                  {me && person.id === me ? <span className="text-muted"> (you)</span> : null}
                </span>
                {person.roles?.length ? <span className="block truncate text-xs text-subtle">{person.roles.map(role => (roleLabel ? roleLabel(role) : role)).join(', ')}</span> : null}
              </span>
              {on ? <Check className="size-4 text-brand-600" aria-hidden /> : null}
            </label>
          );
        })}
        {!shown.length ? <p className="px-2 py-2 text-sm text-muted">{people.length ? 'Nobody matches.' : 'Nobody to tag yet.'}</p> : null}
      </div>
    </fieldset>
  );
}
