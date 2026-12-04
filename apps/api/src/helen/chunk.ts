import { createHash } from 'node:crypto';

/** About how long one piece of the index is: long enough to answer from, short enough to embed and quote. */
export const chunkChars = 1800;

/** Splits a line longer than `max` at sentence ends, then at spaces, never mid-word unless a word is itself too long. */
export function splitLine(line: string, max = chunkChars): string[] {
  if (line.length <= max) return [line];
  const pieces: string[] = [];
  let rest = line;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const sentence = Math.max(window.lastIndexOf('. '), window.lastIndexOf('; '), window.lastIndexOf(': '));
    const space = window.lastIndexOf(' ');
    const cut = sentence > max / 2 ? sentence + 1 : space > max / 2 ? space : max;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/**
 * Packs lines into pieces of about `max` characters, each starting with the record's header (who and what it is), so
 * every piece can be found and read on its own.
 */
export function chunkLines(header: string[], body: string[], max = chunkChars): string[] {
  const head = header.filter(Boolean).join('\n');
  const room = Math.max(400, max - head.length);
  const lines = body.filter(line => line.trim()).flatMap(line => splitLine(line, room));
  if (!lines.length) return [head];
  const parts: string[] = [];
  let current: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (current.length && size + line.length + 1 > room) {
      parts.push([head, ...current].filter(Boolean).join('\n'));
      current = [];
      size = 0;
    }
    current.push(line);
    size += line.length + 1;
  }
  if (current.length) parts.push([head, ...current].filter(Boolean).join('\n'));
  return parts;
}

export const fingerprint = (...values: Array<string | null | undefined>) => createHash('sha256').update(values.map(value => value ?? '').join('\u0000')).digest('hex');

/** Exact identifiers, lower-cased and de-duplicated: references, emails, phones, ids. */
export function cleanRefs(values: Array<string | number | null | undefined>) {
  const refs = new Set<string>();
  for (const value of values) {
    if (value === null || value === undefined) continue;
    const text = String(value).trim().toLowerCase();
    if (text.length >= 3 && text.length <= 200) refs.add(text);
  }
  return [...refs];
}

/**
 * The identifiers a question might name, to match `refs` exactly: references (T-000123), emails, ids, numbers and
 * phone numbers, written as people type them.
 */
export function refsInQuery(query: string) {
  const refs = new Set<string>();
  for (const raw of query.split(/[\s,;()"'<>]+/)) {
    const token = raw.replace(/^[.:!?]+|[.:!?]+$/g, '').toLowerCase();
    if (token.length < 3 || token.length > 200) continue;
    if (/[0-9@]/.test(token) || /^[a-z]{1,4}-\d+$/.test(token)) refs.add(token);
    // A reference typed without its zeros (T-123 is T-000123).
    const short = /^([a-z]{1,4})-(\d{1,6})$/.exec(token);
    if (short) refs.add(`${short[1]}-${short[2].padStart(6, '0')}`);
    // A phone number typed with spaces is one token here only if it was written together; +234... and 0803... both kept.
    if (/^\+?\d{7,15}$/.test(token)) refs.add(token.replace(/^\+/, ''));
  }
  return [...refs];
}
