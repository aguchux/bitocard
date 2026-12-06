"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, Code2, GraduationCap, PartyPopper, Rocket } from "lucide-react";
import { Card, ErrorState, errorMessage, GuideStepView, type GuideStepStatus, Skeleton, cn } from "@bitocard/admin-ui";
import { AppLink } from "@bitocard/admin-ui/shell";
import { type GuideKey, type GuideStep, type ResellerGuide, type ResellerGuideSummary, fillGuide, useGuideQuery, useGuidesQuery } from "@bitocard/api-client/reseller";
import { useReseller } from "./reseller";

/** What each guide is for, in a reseller's words, with its icon and address. */
export const guideFacts: Record<GuideKey, { href: string; icon: typeof Code2; short: string; who: string; tone: string }> = {
  api: { href: "/guides/api", icon: Code2, short: "Sell through the API", who: "You have your own website, app or system and want BitoCard’s products inside it, under your brand.", tone: "from-violet-600 to-brand-500" },
  store: { href: "/guides/store", icon: Rocket, short: "Build your store", who: "You want a ready-made branded store on yourname.bitocard.com or your own domain, with no code.", tone: "from-navy-900 to-brand-500" },
};

/** Steps without checks the reseller marked as read, kept on this browser per account and guide. */
function useManualDone(resellerId: string, key: GuideKey) {
  const storageKey = `bc_guide_${resellerId}_${key}`;
  const [done, setDone] = useState<string[]>([]);
  useEffect(() => {
    try {
      // Read once mounted, so server and client markup match.
      const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]") as unknown;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDone(Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : []);
    } catch {
      setDone([]);
    }
  }, [storageKey]);
  const toggle = useCallback(
    (id: string, on?: boolean) =>
      setDone(current => {
        const next = (on ?? !current.includes(id)) ? Array.from(new Set([...current, id])) : current.filter(item => item !== id);
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Private browsing: progress lasts this visit only.
        }
        return next;
      }),
    [storageKey],
  );
  return [done, toggle] as const;
}

export function stepStatus(step: GuideStep, checks: ResellerGuide["checks"], manual: string[]): GuideStepStatus {
  if (step.checks.length) return step.checks.every(check => checks[check]) ? "done" : "todo";
  return manual.includes(step.id) ? "manual-done" : "manual";
}

const isDone = (status: GuideStepStatus) => status === "done" || status === "manual-done";

function ProgressBar({ done, total, label }: { done: number; total: number; label: string }) {
  const share = total ? Math.round((done / total) * 100) : 0;
  return (
    <div>
      <div className="flex items-center justify-between text-xs font-semibold text-muted">
        <span>{label}</span>
        <span className="tabular-nums">{`${done} of ${total}`}</span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-canvas" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={label}>
        <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-brand-500 transition-[width] duration-500" style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

/**
 * One guide as a wizard: a slide per step with what is on screen, code to copy and whether the account has done it;
 * the steps down the side (a row of dots on phones), Back and Next, the arrow keys, and `?step=<id>` to link to one.
 * It opens at the step asked for, else the first step not done.
 */
export function GuideWizard({ guideKey }: { guideKey: GuideKey }) {
  const { membership } = useReseller();
  const query = useGuideQuery(guideKey);
  const guide = query.data;
  const [manual, toggleManual] = useManualDone(membership.reseller.id, guideKey);
  const [index, setIndex] = useState<number | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const statuses = useMemo(() => (guide ? guide.steps.map(step => stepStatus(step, guide.checks, manual)) : []), [guide, manual]);
  const doneCount = statuses.filter(isDone).length;

  // Where to start: ?step=<id>, else the first step not done (the first step once all are done).
  useEffect(() => {
    if (!guide || index !== null) return;
    const wanted = new URLSearchParams(window.location.search).get("step");
    const asked = wanted ? guide.steps.findIndex(step => step.id === wanted) : -1;
    const firstOpen = statuses.findIndex(status => !isDone(status));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIndex(asked >= 0 ? asked : firstOpen >= 0 ? firstOpen : 0);
  }, [guide, index, statuses]);

  const go = useCallback(
    (next: number) => {
      if (!guide) return;
      const clamped = Math.max(0, Math.min(guide.steps.length - 1, next));
      setIndex(clamped);
      const url = new URL(window.location.href);
      url.searchParams.set("step", guide.steps[clamped].id);
      window.history.replaceState(window.history.state, "", url);
      top.current?.scrollIntoView?.({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    },
    [guide],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (index === null || event.altKey || event.ctrlKey || event.metaKey || target?.closest("input, textarea, select, [contenteditable], [role=tablist]")) return;
      if (event.key === "ArrowRight") go(index + 1);
      if (event.key === "ArrowLeft") go(index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, index]);

  if (query.isError && !guide) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (!guide || index === null) return <Skeleton className="h-[32rem] w-full rounded-2xl" />;

  const step = guide.steps[index];
  const last = index === guide.steps.length - 1;
  const fill = (text: string) => fillGuide(text, guide.context);
  const Icon = guideFacts[guideKey].icon;
  const finished = doneCount === guide.steps.length;

  return (
    <div ref={top} className="scroll-mt-24 space-y-5">
      <section className={cn("overflow-hidden rounded-2xl bg-gradient-to-br p-5 text-white shadow-card sm:p-6", guideFacts[guideKey].tone)}>
        <div className="flex flex-wrap items-start gap-4">
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/15">
            <Icon className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{fill(guide.title)}</h1>
            <p className="mt-1.5 max-w-3xl text-sm text-white/85">{fill(guide.intro)}</p>
          </div>
        </div>
        <div className="mt-5 rounded-xl bg-white/95 p-3 text-ink">
          <ProgressBar done={doneCount} total={guide.steps.length} label="Your progress" />
        </div>
      </section>

      {finished ? (
        <div role="status" className="flex items-center gap-3 rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-900 ring-1 ring-emerald-200">
          <PartyPopper className="size-5 shrink-0 text-emerald-600" aria-hidden />
          Every step is done. You can come back to any step whenever you need it.
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <nav aria-label="Steps" className="lg:sticky lg:top-24 lg:self-start">
          <ol className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] lg:flex-col lg:gap-0.5 lg:overflow-visible [&::-webkit-scrollbar]:hidden">
            {guide.steps.map((item, at) => {
              const status = statuses[at];
              const current = at === index;
              return (
                <li key={item.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => go(at)}
                    aria-current={current ? "step" : undefined}
                    aria-label={`Step ${at + 1}: ${fill(item.title)}${isDone(status) ? " (done)" : ""}`}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-xl text-left text-sm transition-colors",
                      "size-9 justify-center lg:h-auto lg:min-h-10 lg:w-full lg:justify-start lg:px-3 lg:py-2",
                      current ? "bg-white font-semibold text-ink shadow-card ring-1 ring-brand-200" : "text-muted hover:bg-white hover:text-ink",
                    )}
                  >
                    {isDone(status) ? (
                      <CheckCircle2 className="size-5 shrink-0 text-emerald-600" aria-hidden />
                    ) : (
                      <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold", current ? "bg-brand-500 text-white" : "bg-canvas text-muted ring-1 ring-line")}>
                        {at + 1}
                      </span>
                    )}
                    <span className="hidden truncate lg:inline">{fill(item.title)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <Card className="p-5 sm:p-7">
          <GuideStepView
            step={step}
            number={index + 1}
            total={guide.steps.length}
            context={guide.context}
            status={statuses[index]}
            onToggleManual={() => toggleManual(step.id)}
          />
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
            <button
              type="button"
              onClick={() => go(index - 1)}
              disabled={index === 0}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-muted hover:bg-canvas hover:text-ink disabled:opacity-40"
            >
              <ArrowLeft className="size-4" aria-hidden /> Back
            </button>
            <span className="text-xs text-subtle">Use ← and → to move between steps</span>
            {last ? (
              <AppLink
                href="/guides"
                onClick={() => {
                  if (!step.checks.length) toggleManual(step.id, true);
                }}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
              >
                Finish <CheckCircle2 className="size-4" aria-hidden />
              </AppLink>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (!step.checks.length) toggleManual(step.id, true);
                  go(index + 1);
                }}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-500 px-5 text-sm font-semibold text-white shadow-sm hover:bg-brand-600"
              >
                {`Next: ${fill(guide.steps[index + 1].title)}`} <ArrowRight className="size-4" aria-hidden />
              </button>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

function GuideCard({ summary }: { summary: ResellerGuideSummary }) {
  const facts = guideFacts[summary.key];
  const Icon = facts.icon;
  const started = summary.done > 0;
  return (
    <Card className="flex flex-col overflow-hidden">
      <div className={cn("bg-gradient-to-br p-5 text-white", facts.tone)}>
        <span aria-hidden className="grid size-11 place-items-center rounded-2xl bg-white/15">
          <Icon className="size-6" />
        </span>
        <h2 className="mt-4 text-xl font-extrabold">{summary.title}</h2>
        <p className="mt-1 text-sm text-white/85">{facts.who}</p>
      </div>
      <div className="flex flex-1 flex-col gap-4 p-5">
        <p className="text-sm text-muted">{summary.intro.replace(/\{\{[a-z_]+\}\}/g, "yourname")}</p>
        <ProgressBar done={summary.done} total={summary.tracked} label={`${summary.steps} steps · done on your account`} />
        <AppLink href={facts.href} className="mt-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-500 px-5 text-sm font-semibold text-white shadow-sm hover:bg-brand-600">
          {summary.done >= summary.tracked && summary.tracked ? "Review the guide" : started ? "Continue" : "Start the guide"}
          <ArrowRight className="size-4" aria-hidden />
        </AppLink>
      </div>
    </Card>
  );
}

/** Guides' first page: the two guides, who each is for, and how far the account has got. */
export function GuidesOverview() {
  const query = useGuidesQuery();
  if (query.isError && !query.data) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  return (
    <div className="grid gap-5 md:grid-cols-2">
      {query.data
        ? query.data.data.map(summary => <GuideCard key={summary.key} summary={summary} />)
        : [0, 1].map(item => <Skeleton key={item} className="h-80 w-full rounded-2xl" />)}
    </div>
  );
}

/** The header's Guides button (top right): both guides with their progress, a click away from any page. */
export function GuidesMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const query = useGuidesQuery(undefined, { skip: !open });
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-white px-3 text-xs font-semibold text-ink hover:border-brand-300 hover:text-brand-700"
      >
        <GraduationCap className="size-4 text-brand-500" aria-hidden />
        <span className="hidden sm:inline">Guides</span>
      </button>
      {open ? (
        <div role="menu" aria-label="Guides" className="absolute right-0 z-30 mt-2 w-80 rounded-2xl border border-line bg-white p-2 shadow-xl">
          {(["api", "store"] as const).map(key => {
            const facts = guideFacts[key];
            const Icon = facts.icon;
            const summary = query.data?.data.find(item => item.key === key);
            return (
              <AppLink key={key} href={facts.href} role="menuitem" onClick={() => setOpen(false)} className="flex items-start gap-3 rounded-xl p-3 hover:bg-canvas">
                <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white", facts.tone)}>
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">{facts.short}</span>
                  <span className="block text-xs text-muted">
                    {summary ? (summary.tracked && summary.done >= summary.tracked ? "Done on your account" : `${summary.done} of ${summary.tracked} done`) : "Step by step"}
                  </span>
                </span>
                {summary && summary.tracked && summary.done >= summary.tracked ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden /> : <Circle className="size-4 shrink-0 text-subtle" aria-hidden />}
              </AppLink>
            );
          })}
          <AppLink href="/guides" role="menuitem" onClick={() => setOpen(false)} className="mt-1 block rounded-xl px-3 py-2 text-center text-xs font-semibold text-brand-600 hover:bg-canvas">
            All guides
          </AppLink>
        </div>
      ) : null}
    </div>
  );
}
