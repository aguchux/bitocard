/** A date of birth typed as YYYY-MM-DD: a real date, 18 or older. Null when it is not. */
export function birthDateProblem(value: string, now = new Date()): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
  if (!date || date.toISOString().slice(0, 10) !== value.trim()) return 'Enter your date of birth as YYYY-MM-DD, for example 1990-04-21.';
  const adult = new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate()));
  return date > adult ? 'You must be 18 or older.' : null;
}
