"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Eye, Plus, Sparkles, Trash2 } from "lucide-react";
import { ActionDialog, Badge, Button, Card, CardHeader, errorMessage, Field, formatDateTime, GuideStepView, Input, Notice, Select, Skeleton, Tabs, Textarea, cn } from "@bitocard/admin-ui";
import { AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  type AdminGuide,
  type GuideCodeLanguage,
  type GuideContent,
  type GuideKey,
  type GuideStep,
  useAdminGuideQuery,
  useDiscardGuideDraftMutation,
  usePublishGuideMutation,
  useRestoreGuideVersionMutation,
  useSaveGuideDraftMutation,
} from "@bitocard/api-client/admin";

const languages: GuideCodeLanguage[] = ["bash", "node", "python", "php", "json", "dns", "text"];
/** How placeholders look in the admin preview (SHQ fills in each reseller's own). */
const sampleContext = { api_url: "https://api.bitocard.com", docs_url: "https://docs.bitocard.com", store_url: "https://adadigital.bitocard.com", subdomain: "adadigital", currency: "NGN", country: "NG", business: "Ada Digital" };

const lines = (text: string) => text.split("\n").map(line => line.trim()).filter(Boolean);
const newStep = (taken: string[]): GuideStep => {
  let n = taken.length + 1;
  while (taken.includes(`step-${n}`)) n += 1;
  return { id: `step-${n}`, title: "New step", summary: "One sentence on what this step does.", body: "What the reseller needs to know.", screen: null, shows: [], code: [], tips: [], links: [], checks: [] };
};

/** One step's form: words, the screen with what is on it, code samples, tips, links and the checks that tick it off. */
function StepForm({ step, onChange, checks, ids }: { step: GuideStep; onChange: (step: GuideStep) => void; checks: AdminGuide["checks"]; ids: string[] }) {
  const set = <K extends keyof GuideStep>(key: K, value: GuideStep[K]) => onChange({ ...step, [key]: value });
  const prefix = `step-${step.id}`;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Id" htmlFor={`${prefix}-id`} hint="Lower-case letters, digits and hyphens; links use it (?step=)." error={ids.filter(id => id === step.id).length > 1 ? "Another step has this id." : undefined}>
          <Input id={`${prefix}-id`} value={step.id} onChange={event => set("id", event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} />
        </Field>
        <Field label="Title" htmlFor={`${prefix}-title`}>
          <Input id={`${prefix}-title`} value={step.title} maxLength={80} onChange={event => set("title", event.target.value)} />
        </Field>
      </div>
      <Field label="Summary" htmlFor={`${prefix}-summary`}>
        <Input id={`${prefix}-summary`} value={step.summary} maxLength={200} onChange={event => set("summary", event.target.value)} />
      </Field>
      <Field label="Body" htmlFor={`${prefix}-body`} hint="Blank line between paragraphs; lines starting “- ” are a list; **bold** and `code`. Placeholders: {{store_url}}, {{currency}}, {{api_url}}…">
        <Textarea id={`${prefix}-body`} rows={8} value={step.body} maxLength={4000} onChange={event => set("body", event.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Screen: SHQ path" htmlFor={`${prefix}-path`} hint="For example /store/new. Empty: no screen.">
          <Input id={`${prefix}-path`} value={step.screen?.path ?? ""} onChange={event => set("screen", event.target.value ? { path: event.target.value, label: step.screen?.label ?? "" } : null)} />
        </Field>
        <Field label="Screen: where it is" htmlFor={`${prefix}-label`} hint="For example Store › New store.">
          <Input id={`${prefix}-label`} value={step.screen?.label ?? ""} disabled={!step.screen} onChange={event => step.screen && set("screen", { ...step.screen, label: event.target.value })} />
        </Field>
      </div>
      <Field label="On screen, in order" htmlFor={`${prefix}-shows`} hint="One line each: what the reseller sees and does.">
        <Textarea id={`${prefix}-shows`} rows={5} value={step.shows.join("\n")} onChange={event => set("shows", lines(event.target.value))} />
      </Field>
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-ink">Code samples</p>
          <Button type="button" size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => set("code", [...step.code, { language: "node", label: "Node.js", code: "" }])} disabled={step.code.length >= 8}>
            Add sample
          </Button>
        </div>
        {step.code.map((sample, index) => (
          <div key={index} className="space-y-2 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Tab" htmlFor={`${prefix}-code-${index}-label`}>
                <Input id={`${prefix}-code-${index}-label`} value={sample.label} onChange={event => set("code", step.code.map((item, at) => (at === index ? { ...item, label: event.target.value } : item)))} />
              </Field>
              <Field label="Language" htmlFor={`${prefix}-code-${index}-language`}>
                <Select id={`${prefix}-code-${index}-language`} value={sample.language} onChange={event => set("code", step.code.map((item, at) => (at === index ? { ...item, language: event.target.value as GuideCodeLanguage } : item)))}>
                  {languages.map(language => (
                    <option key={language} value={language}>
                      {language}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button type="button" size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => set("code", step.code.filter((_item, at) => at !== index))}>
                Remove
              </Button>
            </div>
            <Textarea aria-label={`${sample.label} code`} rows={8} className="font-mono text-xs" value={sample.code} onChange={event => set("code", step.code.map((item, at) => (at === index ? { ...item, code: event.target.value } : item)))} />
          </div>
        ))}
      </div>
      <Field label="Tips" htmlFor={`${prefix}-tips`} hint="One line each.">
        <Textarea id={`${prefix}-tips`} rows={3} value={step.tips.join("\n")} onChange={event => set("tips", lines(event.target.value))} />
      </Field>
      <Field label="Links" htmlFor={`${prefix}-links`} hint="One line each: words | address (an SHQ path or https://).">
        <Textarea
          id={`${prefix}-links`}
          rows={3}
          value={step.links.map(link => `${link.label} | ${link.href}`).join("\n")}
          onChange={event =>
            set(
              "links",
              lines(event.target.value).map(line => {
                const [label, ...rest] = line.split("|");
                return { label: label.trim(), href: rest.join("|").trim() };
              }),
            )
          }
        />
      </Field>
      <fieldset>
        <legend className="text-sm font-semibold text-ink">Ticked off when the account has…</legend>
        <p className="text-xs text-muted">None ticked: the reseller marks the step as read.</p>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {checks.map(check => (
            <label key={check.key} className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={step.checks.includes(check.key)}
                onChange={event => set("checks", event.target.checked ? [...step.checks, check.key] : step.checks.filter(item => item !== check.key))}
              />
              {check.label}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/**
 * One implementation guide in the admin app: the draft (an admin's or Helen's) edited step by step with SHQ's own
 * preview, saved, published to every reseller at once, or discarded; and earlier versions to restore.
 */
export function GuideEditor({ guideKey }: { guideKey: GuideKey }) {
  const admin = useAdmin();
  const editor = can(admin, "operations");
  const query = useAdminGuideQuery(guideKey);
  const data = query.data;
  const [save, saving] = useSaveGuideDraftMutation();
  const [publish] = usePublishGuideMutation();
  const [discard] = useDiscardGuideDraftMutation();
  const [restore] = useRestoreGuideVersionMutation();
  const [content, setContent] = useState<GuideContent | null>(null);
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<"edit" | "preview">("preview");
  const [dirty, setDirty] = useState(false);
  const [dialog, setDialog] = useState<null | "publish" | "discard" | { version: number }>(null);
  const [error, setError] = useState<string | null>(null);

  // Start from the draft when there is one, else the published guide; reload after each save.
  const source = data ? (data.draft?.content ?? data.published) : null;
  useEffect(() => {
    if (!source || dirty) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setContent(source);
  }, [source, dirty]);

  const change = (next: GuideContent) => {
    setContent(next);
    setDirty(true);
  };
  const ids = useMemo(() => content?.steps.map(step => step.id) ?? [], [content]);

  if (query.isError && !data) return <Notice tone="red">{errorMessage(query.error)}</Notice>;
  if (!data || !content) return <Skeleton className="h-[32rem] w-full rounded-2xl" />;

  const step = content.steps[Math.min(selected, content.steps.length - 1)];
  const setStep = (next: GuideStep) => change({ ...content, steps: content.steps.map((item, at) => (at === selected ? next : item)) });
  const move = (by: -1 | 1) => {
    const to = selected + by;
    if (to < 0 || to >= content.steps.length) return;
    const steps = [...content.steps];
    [steps[selected], steps[to]] = [steps[to], steps[selected]];
    change({ ...content, steps });
    setSelected(to);
  };
  const saveDraft = async () => {
    setError(null);
    try {
      await save({ key: guideKey, content }).unwrap();
      setDirty(false);
    } catch (problem) {
      setError(errorMessage(problem));
    }
  };
  const checkLabels = Object.fromEntries(data.checks.map(check => [check.key, check.label]));

  return (
    <div className="space-y-5">
      {data.draft ? (
        <Notice tone={data.draft.by === "helen" ? "blue" : "amber"} title={data.draft.by === "helen" ? "Helen drafted changes" : "A draft is waiting"}>
          {`Not published: resellers still see ${data.default ? "BitoCard’s default guide" : `version ${data.version}`}. Last changed ${formatDateTime(data.draft.updated_at)}.`}
          {data.draft.note ? <span className="mt-1 block italic">{`“${data.draft.note}”`}</span> : null}
        </Notice>
      ) : null}
      {error ? <Notice tone="red">{error}</Notice> : null}

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={data.default ? "grey" : "green"}>{data.default ? "Default guide" : `Version ${data.version}`}</Badge>
            {data.published_at ? <span className="text-muted">{`Published ${formatDateTime(data.published_at)}`}</span> : null}
            {dirty ? <Badge tone="amber">Unsaved changes</Badge> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <AppLink
              href={`/helen?ask=${encodeURIComponent(`Read the ${guideKey} implementation guide and suggest improvements. Then, if I agree, update its draft.`)}`}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-semibold text-ink hover:bg-canvas"
            >
              <Sparkles className="size-4 text-brand-500" aria-hidden /> Ask Helen
            </AppLink>
            {editor ? (
              <>
                <Button size="sm" variant="secondary" loading={saving.isLoading} disabled={!dirty} onClick={() => void saveDraft()}>
                  Save draft
                </Button>
                <Button size="sm" disabled={dirty || !data.draft} onClick={() => setDialog("publish")}>
                  Publish
                </Button>
                <Button size="sm" variant="ghost" disabled={!data.draft && !dirty} onClick={() => (dirty && !data.draft ? (setDirty(false), setContent(data.published)) : setDialog("discard"))}>
                  Discard draft
                </Button>
              </>
            ) : null}
          </div>
        </div>
        {editor ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Guide title" htmlFor="guide-title">
              <Input id="guide-title" value={content.title} maxLength={80} onChange={event => change({ ...content, title: event.target.value })} />
            </Field>
            <Field label="Introduction" htmlFor="guide-intro">
              <Textarea id="guide-intro" rows={2} value={content.intro} maxLength={600} onChange={event => change({ ...content, intro: event.target.value })} />
            </Field>
          </div>
        ) : null}
      </Card>

      <div className="grid gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <Card className="self-start p-3">
          <ol className="space-y-0.5">
            {content.steps.map((item, at) => (
              <li key={`${item.id}-${at}`}>
                <button
                  type="button"
                  onClick={() => setSelected(at)}
                  aria-current={at === selected ? "step" : undefined}
                  className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm", at === selected ? "bg-brand-50 font-semibold text-brand-800" : "text-muted hover:bg-canvas hover:text-ink")}
                >
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-canvas text-[10px] font-bold ring-1 ring-line">{at + 1}</span>
                  <span className="truncate">{item.title}</span>
                </button>
              </li>
            ))}
          </ol>
          {editor ? (
            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
              <Button size="sm" variant="ghost" aria-label="Move step up" icon={<ArrowUp className="size-4" />} disabled={selected === 0} onClick={() => move(-1)} />
              <Button size="sm" variant="ghost" aria-label="Move step down" icon={<ArrowDown className="size-4" />} disabled={selected === content.steps.length - 1} onClick={() => move(1)} />
              <Button
                size="sm"
                variant="ghost"
                icon={<Plus className="size-4" />}
                disabled={content.steps.length >= 30}
                onClick={() => {
                  const steps = [...content.steps];
                  steps.splice(selected + 1, 0, newStep(ids));
                  change({ ...content, steps });
                  setSelected(selected + 1);
                  setView("edit");
                }}
              >
                Add
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<Trash2 className="size-4" />}
                disabled={content.steps.length <= 1}
                onClick={() => {
                  change({ ...content, steps: content.steps.filter((_item, at) => at !== selected) });
                  setSelected(Math.max(0, selected - 1));
                }}
              >
                Remove
              </Button>
            </div>
          ) : null}
        </Card>

        <Card className="p-5 sm:p-6">
          {editor ? (
            <div className="mb-5">
              <Tabs
                label="Edit or preview"
                value={view}
                onChange={setView}
                items={[
                  { value: "preview", label: "Preview as SHQ" },
                  { value: "edit", label: "Edit step" },
                ]}
              />
            </div>
          ) : null}
          {view === "edit" && editor ? (
            <StepForm step={step} onChange={setStep} checks={data.checks} ids={ids} />
          ) : (
            <>
              <p className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted">
                <Eye className="size-3.5" aria-hidden /> As a reseller sees it, with an example store’s values in the placeholders.
              </p>
              <GuideStepView step={step} number={selected + 1} total={content.steps.length} context={sampleContext} status={step.checks.length ? "todo" : "manual"} checkLabels={checkLabels} preview />
            </>
          )}
        </Card>
      </div>

      {data.versions.length ? (
        <Card>
          <CardHeader title="Published versions" description="Restore one into the draft to check it and publish it again." />
          <ul className="divide-y divide-line px-5 pb-3 sm:px-6">
            {data.versions.map(version => (
              <li key={version.version} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  <span className="font-semibold text-ink">{`Version ${version.version}`}</span>
                  <span className="text-muted">{` · ${formatDateTime(version.published_at)}`}</span>
                  {version.note ? <span className="block text-xs text-muted">{version.note}</span> : null}
                </span>
                {editor ? (
                  <Button size="sm" variant="ghost" onClick={() => setDialog({ version: version.version })}>
                    Restore
                  </Button>
                ) : null}
              </li>
            ))}
            {editor ? (
              <li className="flex items-center justify-between gap-3 py-3 text-sm">
                <span className="text-muted">BitoCard’s default guide</span>
                <Button size="sm" variant="ghost" onClick={() => setDialog({ version: 0 })}>
                  Restore
                </Button>
              </li>
            ) : null}
          </ul>
        </Card>
      ) : null}

      <ActionDialog
        open={dialog === "publish"}
        onClose={() => setDialog(null)}
        title="Publish this guide?"
        description="Every reseller sees it in SHQ at once."
        confirmLabel="Publish"
        requireReason={false}
        onConfirm={reason => publish({ key: guideKey, note: reason || null }).unwrap()}
      />
      <ActionDialog
        open={dialog === "discard"}
        onClose={() => setDialog(null)}
        title="Discard the draft?"
        description="Its changes are lost; resellers keep the published guide."
        confirmLabel="Discard"
        tone="danger"
        requireReason={false}
        onConfirm={async () => {
          await discard(guideKey).unwrap();
          setDirty(false);
        }}
      />
      <ActionDialog
        open={typeof dialog === "object" && dialog !== null}
        onClose={() => setDialog(null)}
        title={typeof dialog === "object" && dialog ? (dialog.version ? `Restore version ${dialog.version}?` : "Restore BitoCard’s default guide?") : ""}
        description="It replaces the draft. Nothing changes for resellers until you publish."
        confirmLabel="Restore"
        requireReason={false}
        onConfirm={async () => {
          if (typeof dialog === "object" && dialog) await restore({ key: guideKey, version: dialog.version }).unwrap();
          setDirty(false);
        }}
      />
    </div>
  );
}
