'use client';

import { Fragment, type ReactNode, useState } from 'react';
import { Check, CheckCircle2, Circle, Copy, ExternalLink, Lightbulb, MonitorSmartphone, SquareTerminal } from 'lucide-react';
import { fillGuide, type GuideCodeLanguage, type GuideContext, type GuideStep } from '@bitocard/api-client/reseller';
import { cn } from '../format';
import { AppLink } from '../shell/session';

/** `**bold**` and `` `code` `` inside a line, as React elements (never HTML). */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={index} className="font-semibold text-ink">{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={index} className="rounded bg-canvas px-1 py-0.5 font-mono text-[0.85em] text-ink ring-1 ring-line">{part.slice(1, -1)}</code>;
    return <Fragment key={index}>{part}</Fragment>;
  });
}

/** A step's words: paragraphs on blank lines, "- " lines as a list. */
export function GuideText({ text, className }: { text: string; className?: string }) {
  const blocks: Array<{ kind: 'p'; lines: string[] } | { kind: 'ul'; items: string[] }> = [];
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const last = blocks[blocks.length - 1];
    if (!line.trim()) blocks.push({ kind: 'p', lines: [] });
    else if (/^\s*- /.test(line)) {
      if (last?.kind === 'ul') last.items.push(line.replace(/^\s*- /, ''));
      else blocks.push({ kind: 'ul', items: [line.replace(/^\s*- /, '')] });
    } else if (last?.kind === 'p') last.lines.push(line);
    else blocks.push({ kind: 'p', lines: [line] });
  }
  return (
    <div className={cn('space-y-3 text-sm leading-relaxed text-muted', className)}>
      {blocks.map((block, index) =>
        block.kind === 'ul' ? (
          <ul key={index} className="list-disc space-y-1.5 pl-5 marker:text-brand-400">
            {block.items.map((item, at) => (
              <li key={at}>{inline(item)}</li>
            ))}
          </ul>
        ) : block.lines.length ? (
          <p key={index}>{inline(block.lines.join(' '))}</p>
        ) : null,
      )}
    </div>
  );
}

const languageNames: Record<GuideCodeLanguage, string> = { bash: 'Shell', node: 'JavaScript', python: 'Python', php: 'PHP', json: 'JSON', dns: 'DNS', text: 'Text' };

/** A step's code samples: one tab each, a copy button, the code in a dark panel that scrolls sideways. */
export function GuideCode({ samples, context = {} }: { samples: GuideStep['code']; context?: Partial<GuideContext> }) {
  const [active, setActive] = useState(0);
  const [copied, setCopied] = useState(false);
  if (!samples.length) return null;
  const sample = samples[Math.min(active, samples.length - 1)];
  const code = fillGuide(sample.code, context);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="overflow-hidden rounded-2xl bg-[#0b1437] shadow-card ring-1 ring-black/5">
      <div className="flex items-center gap-2 border-b border-white/10 px-2 pr-3">
        <div role="tablist" aria-label="Code samples" className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {samples.map((item, index) => (
            <button
              key={`${item.label}-${index}`}
              type="button"
              role="tab"
              aria-selected={index === active}
              onClick={() => setActive(index)}
              className={cn('shrink-0 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors', index === active ? 'border-brand-400 text-white' : 'border-transparent text-white/60 hover:text-white')}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className="hidden text-[11px] uppercase tracking-wide text-white/40 sm:inline">{languageNames[sample.language]}</span>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={copied ? 'Copied' : `Copy ${sample.label}`}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-white/80 hover:bg-white/10 hover:text-white"
        >
          {copied ? <Check className="size-3.5 text-emerald-400" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="max-h-[28rem] overflow-auto p-4 text-[12.5px] leading-relaxed text-slate-100">
        <code className="font-mono">{code}</code>
      </pre>
    </div>
  );
}

export type GuideStepStatus = 'done' | 'todo' | 'manual-done' | 'manual';

/** An address in SHQ opens in place; an https:// one in a new tab. In a preview (the admin app) SHQ paths are shown, not followed. */
function GuideLink({ href, children, className, preview }: { href: string; children: ReactNode; className?: string; preview?: boolean }) {
  if (/^https:\/\//.test(href))
    return (
      <a href={href} target="_blank" rel="noreferrer" className={className}>
        {children}
        <ExternalLink className="size-3.5 shrink-0" aria-hidden />
      </a>
    );
  if (preview) return <span className={className} title={`SHQ: ${href}`}>{children}</span>;
  return (
    <AppLink href={href} className={className}>
      {children}
    </AppLink>
  );
}

/**
 * One step of an implementation guide, as SHQ's wizard shows it and the admin app previews it: its status, words,
 * the screen it happens on (screen by screen), code, tips and links, with the reseller's values in its placeholders.
 */
export function GuideStepView({
  step,
  number,
  total,
  context = {},
  status,
  checkLabels,
  onToggleManual,
  preview = false,
}: {
  step: GuideStep;
  number: number;
  total: number;
  context?: Partial<GuideContext>;
  status: GuideStepStatus;
  /** Words for each check (what it looks for), shown under a tracked step. */
  checkLabels?: Partial<Record<string, string>>;
  /** Steps without checks: the reseller marks them done. */
  onToggleManual?: () => void;
  preview?: boolean;
}) {
  const fill = (text: string) => fillGuide(text, context);
  const done = status === 'done' || status === 'manual-done';
  return (
    <article aria-labelledby={`guide-step-${step.id}`} className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700">{`Step ${number} of ${total}`}</span>
          {status === 'done' ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">
              <CheckCircle2 className="size-3.5" aria-hidden /> Done on your account
            </span>
          ) : status === 'todo' ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800 ring-1 ring-amber-200">
              <Circle className="size-3.5" aria-hidden /> Not done yet
            </span>
          ) : onToggleManual ? (
            <button
              type="button"
              onClick={onToggleManual}
              aria-pressed={done}
              className={cn(
                'inline-flex min-h-7 items-center gap-1 rounded-full px-2.5 text-xs font-bold ring-1 transition-colors',
                done ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-white text-muted ring-line hover:text-ink',
              )}
            >
              {done ? <CheckCircle2 className="size-3.5" aria-hidden /> : <Circle className="size-3.5" aria-hidden />}
              {done ? 'Marked as read' : 'Mark as read'}
            </button>
          ) : null}
        </div>
        <h2 id={`guide-step-${step.id}`} className="text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
          {fill(step.title)}
        </h2>
        <p className="text-base text-muted">{fill(step.summary)}</p>
      </header>

      <GuideText text={fill(step.body)} />

      {step.screen || step.shows.length ? (
        <section aria-label="On screen" className="rounded-2xl border border-line bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="inline-flex items-center gap-2 text-sm font-bold text-ink">
              <MonitorSmartphone className="size-4 text-brand-500" aria-hidden />
              {step.screen ? `On screen: ${fill(step.screen.label)}` : 'What you will see'}
            </h3>
            {step.screen ? (
              <GuideLink
                href={fill(step.screen.path)}
                preview={preview}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-brand-500 px-3.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-600"
              >
                {`Open ${fill(step.screen.label).split(' › ')[0]}`}
              </GuideLink>
            ) : null}
          </div>
          {step.shows.length ? (
            <ol className="mt-4 space-y-3">
              {step.shows.map((item, index) => (
                <li key={index} className="flex gap-3 text-sm text-ink">
                  <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-navy-900 text-[11px] font-bold text-white">
                    {index + 1}
                  </span>
                  <span className="pt-0.5">{inline(fill(item))}</span>
                </li>
              ))}
            </ol>
          ) : null}
        </section>
      ) : null}

      {step.code.length ? (
        <section aria-label="Code" className="space-y-2">
          <h3 className="inline-flex items-center gap-2 text-sm font-bold text-ink">
            <SquareTerminal className="size-4 text-brand-500" aria-hidden /> Code
          </h3>
          <GuideCode samples={step.code} context={context} />
        </section>
      ) : null}

      {step.tips.length ? (
        <section aria-label="Tips" className="rounded-2xl bg-amber-50/70 p-4 ring-1 ring-amber-200">
          <ul className="space-y-2">
            {step.tips.map((tip, index) => (
              <li key={index} className="flex gap-2 text-sm text-amber-950">
                <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
                <span>{inline(fill(tip))}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {step.links.length ? (
        <div className="flex flex-wrap gap-2">
          {step.links.map(link => (
            <GuideLink
              key={link.href}
              href={fill(link.href)}
              preview={preview}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-white px-3.5 text-sm font-semibold text-ink hover:border-brand-300 hover:text-brand-700"
            >
              {fill(link.label)}
            </GuideLink>
          ))}
        </div>
      ) : null}

      {step.checks.length && checkLabels ? (
        <p className="text-xs text-subtle">{`Ticked off when: ${step.checks.map(check => (checkLabels[check] ?? check).toLowerCase()).join('; ')}.`}</p>
      ) : null}
    </article>
  );
}
