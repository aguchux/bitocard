// Data plans grouped by how long they last (Daily, Weekly, Monthly…), so the Mobile tab shows a few groups and the
// customer opens one, instead of every plan in one long list. The length is read from the plan's name, as suppliers
// write it ("1 day", "7 days", "24 hrs", "2 weeks", "Monthly", "3 months").

export type PlanGroupKey = 'daily' | 'days' | 'weekly' | 'monthly' | 'quarterly' | 'half_year' | 'yearly' | 'other';

export const planGroups: { key: PlanGroupKey; label: string }[] = [
  { key: 'daily', label: 'Daily plans' },
  { key: 'days', label: '2 to 6 days' },
  { key: 'weekly', label: 'Weekly plans' },
  { key: 'monthly', label: 'Monthly plans' },
  { key: 'quarterly', label: '90-day plans' },
  { key: 'half_year', label: '6-month plans' },
  { key: 'yearly', label: 'Yearly plans' },
  { key: 'other', label: 'Other plans' },
];

const units: [RegExp, number][] = [
  [/(\d+(?:\.\d+)?)\s*-?\s*(?:hrs?|hours?)\b/i, 1 / 24],
  [/(\d+(?:\.\d+)?)\s*-?\s*days?\b/i, 1],
  [/(\d+(?:\.\d+)?)\s*-?\s*(?:wks?|weeks?)\b/i, 7],
  [/(\d+(?:\.\d+)?)\s*-?\s*(?:mths?|months?)\b/i, 30],
  [/(\d+(?:\.\d+)?)\s*-?\s*(?:yrs?|years?)\b/i, 365],
];

const words: [RegExp, number][] = [
  [/\b(?:bi-?weekly|fortnight(?:ly)?)\b/i, 14],
  [/\b(?:daily|night|nightly|overnight)\b/i, 1],
  [/\bweekly\b/i, 7],
  [/\bmonthly\b/i, 30],
  [/\bquarterly\b/i, 90],
  [/\b(?:yearly|annual|annually)\b/i, 365],
  [/\bweek\b/i, 7],
  [/\bmonth\b/i, 30],
  [/\bday\b/i, 1],
  [/\byear\b/i, 365],
];

/** How many days a plan lasts, from its name; null when the name does not say. */
export function planDays(name: string): number | null {
  let best: { at: number; days: number } | null = null;
  for (const [pattern, size] of units) {
    const match = pattern.exec(name);
    if (match && (!best || match.index < best.at)) best = { at: match.index, days: Number(match[1]) * size };
  }
  if (best) return best.days;
  for (const [pattern, days] of words) if (pattern.test(name)) return days;
  return null;
}

/** The group a plan of that length belongs to. */
export function planGroupOf(days: number | null): PlanGroupKey {
  if (days === null || !Number.isFinite(days) || days <= 0) return 'other';
  if (days <= 1) return 'daily';
  if (days < 7) return 'days';
  if (days <= 14) return 'weekly';
  if (days <= 45) return 'monthly';
  if (days <= 120) return 'quarterly';
  if (days <= 270) return 'half_year';
  return 'yearly';
}

/** The groups that have plans, shortest first, each with its plans cheapest first and its lowest price. */
export function groupPlans<P extends { name: string; from: number }>(plans: P[]) {
  const byKey = new Map<PlanGroupKey, P[]>();
  for (const plan of plans) {
    const key = planGroupOf(planDays(plan.name));
    byKey.set(key, [...(byKey.get(key) ?? []), plan]);
  }
  return planGroups
    .filter(group => byKey.has(group.key))
    .map(group => {
      const list = [...byKey.get(group.key)!].sort((a, b) => a.from - b.from || (planDays(a.name) ?? 0) - (planDays(b.name) ?? 0));
      return { ...group, plans: list, from: list[0].from };
    });
}
