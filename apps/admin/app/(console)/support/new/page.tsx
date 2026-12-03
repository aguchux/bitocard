"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Search, Store, User, X } from "lucide-react";
import { Button, Card, CardHeader, Field, Input, Notice, PageHeader, Select, errorMessage, ticketCategoryLabels, ticketPriorityLabels, useDebounced } from "@bitocard/admin-ui";
import { AdminShell } from "@bitocard/admin-ui/shell";
import { RichTextEditor, type RichValue } from "@bitocard/ui/rich-text";
import {
  type TicketCategory,
  type TicketPriority,
  type TicketRequester,
  type TicketRequesterMatch,
  type TicketTeam,
  ticketCategories,
  ticketPriorities,
  ticketTeamLabels,
  ticketTeams,
  useOpenAdminTicketMutation,
  useTicketAssigneesQuery,
  useTicketRequestersQuery,
} from "@bitocard/api-client/admin";

const kindLabel: Record<TicketRequester, string> = { customer: "Customer", reseller: "Reseller" };

/** What a match is shown as: the person or business, how to reach them, and where they are. */
function matchLines(match: TicketRequesterMatch) {
  if (match.kind === "customer") {
    return { title: match.name || match.email, detail: [match.email, match.phone].filter(Boolean).join(" · "), where: `${match.store.name}${match.store.reseller_name ? ` (${match.store.reseller_name})` : ""}${match.country ? ` · ${match.country}` : ""}` };
  }
  return { title: match.name, detail: match.owner ? [match.owner.name, match.owner.email].filter(Boolean).join(" · ") : "No owner", where: `${match.country ?? "No country"} · ${match.status}` };
}

/** Finds the customer or reseller as the admin types (name, email or phone), and keeps the one chosen. */
function RequesterPicker({ kind, chosen, onChoose }: { kind: TicketRequester; chosen: TicketRequesterMatch | null; onChoose: (match: TicketRequesterMatch | null) => void }) {
  const id = useId();
  const [words, setWords] = useState("");
  const settled = useDebounced(words.trim(), 250);
  const found = useTicketRequestersQuery({ kind, q: settled }, { skip: settled.length < 2 || Boolean(chosen) });
  const matches = settled.length >= 2 ? (found.data?.data ?? []) : [];

  if (chosen) {
    const lines = matchLines(chosen);
    return (
      <div className="flex items-start justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50/50 p-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-brand-600">{chosen.kind === "customer" ? <User className="size-4" aria-hidden /> : <Store className="size-4" aria-hidden />}</span>
          <div className="min-w-0">
            <p className="font-semibold break-words text-ink">{lines.title}</p>
            <p className="text-sm break-words text-muted">{lines.detail}</p>
            <p className="text-xs text-subtle">{lines.where}</p>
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
        <span className="sr-only">{`Find the ${kind}`}</span>
        <Search className="pointer-events-none absolute left-3.5 size-4 text-subtle" aria-hidden />
        <Input
          id={`${id}-find`}
          type="search"
          autoComplete="off"
          autoFocus
          placeholder={kind === "customer" ? "Email, name or phone" : "Business, owner’s name or email"}
          value={words}
          onChange={event => setWords(event.target.value)}
          className="pl-10"
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={`${id}-matches`}
        />
      </label>
      {settled.length >= 2 ? (
        found.isFetching && !matches.length ? (
          <p className="text-sm text-muted">Looking…</p>
        ) : found.error ? (
          <Notice tone="red">{errorMessage(found.error)}</Notice>
        ) : matches.length ? (
          <ul id={`${id}-matches`} role="listbox" aria-label={`Matching ${kind}s`} className="divide-y divide-line overflow-hidden rounded-xl border border-line">
            {matches.map(match => {
              const lines = matchLines(match);
              return (
                <li key={match.id} role="option" aria-selected={false}>
                  <button type="button" onClick={() => onChoose(match)} className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-canvas focus-visible:bg-canvas">
                    <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-canvas text-muted">{match.kind === "customer" ? <User className="size-4" aria-hidden /> : <Store className="size-4" aria-hidden />}</span>
                    <span className="min-w-0">
                      <span className="block font-semibold break-words text-ink">{lines.title}</span>
                      <span className="block text-sm break-words text-muted">{lines.detail}</span>
                      <span className="block text-xs text-subtle">{lines.where}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted">{`No ${kind} matches “${settled}”.`}</p>
        )
      ) : (
        <p className="text-xs text-subtle">Type at least two characters.</p>
      )}
    </div>
  );
}

/**
 * Opening a ticket for a customer or reseller who reached BitoCard another way (WhatsApp, a call): who it is for, the
 * subject and what they need, then the admin and teams it is handed to (they are told). The requester is told too, and
 * can read and reply to it from their account.
 */
export default function NewAdminTicketPage() {
  const id = useId();
  const router = useRouter();
  const [open, state] = useOpenAdminTicketMutation();
  const assignees = useTicketAssigneesQuery();
  const [kind, setKind] = useState<TicketRequester>("customer");
  const [requester, setRequester] = useState<TicketRequesterMatch | null>(null);
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<TicketCategory>("other");
  const [priority, setPriority] = useState<TicketPriority>("normal");
  const [message, setMessage] = useState<RichValue>({ html: "", text: "" });
  const [teams, setTeams] = useState<TicketTeam[]>([]);
  const [assignee, setAssignee] = useState("");
  const [tried, setTried] = useState(false);

  const problems = {
    requester: requester ? undefined : `Choose the ${kind}.`,
    subject: subject.trim().length >= 3 ? undefined : "Give it a title of at least 3 characters.",
    message: message.text.trim().length < 3 ? "Say what they need (at least 3 characters)." : message.text.length > 5000 ? "Keep it under 5,000 characters." : undefined,
  };
  const valid = !problems.requester && !problems.subject && !problems.message;

  const switchKind = (next: TicketRequester) => {
    setKind(next);
    setRequester(null);
  };
  const toggleTeam = (team: TicketTeam) => setTeams(current => (current.includes(team) ? current.filter(item => item !== team) : [...current, team]));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!valid || !requester) return;
    const created = await open({
      requester: kind,
      ...(kind === "customer" ? { customer_id: requester.id } : { reseller_id: requester.id }),
      subject: subject.trim(),
      category,
      priority,
      message: message.text,
      ...(message.html ? { message_html: message.html } : {}),
      ...(teams.length ? { teams } : {}),
      ...(assignee ? { assignee_id: assignee } : {}),
    })
      .unwrap()
      .catch(() => null);
    if (created) router.push(`/support/${created.id}`);
  };

  return (
    <AdminShell section="support" current="/support" crumbs={[{ label: "Support", href: "/support" }, { label: "New ticket" }]}>
      <PageHeader title="New ticket" description="Open a ticket for a customer or reseller who reached you another way, such as WhatsApp or a call. They are told, and can read and reply to it from their account." />
      <form onSubmit={submit} noValidate className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="space-y-4 p-5 sm:p-6">
          {state.error ? <Notice tone="red">{errorMessage(state.error)}</Notice> : null}
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-ink">Who is it for?</legend>
            <div role="radiogroup" className="grid grid-cols-2 gap-2 sm:max-w-sm">
              {(["customer", "reseller"] as const).map(item => (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={kind === item}
                  onClick={() => switchKind(item)}
                  className={`flex min-h-11 items-center justify-center gap-2 rounded-xl border text-sm font-semibold ${kind === item ? "border-brand-500 bg-brand-50 text-ink" : "border-line text-muted hover:text-ink"}`}
                >
                  {kind === item ? <Check className="size-4 text-brand-600" aria-hidden /> : null}
                  {kindLabel[item]}
                </button>
              ))}
            </div>
          </fieldset>
          <Field label={kind === "customer" ? "Customer" : "Reseller"} htmlFor={`${id}-requester`} error={tried ? problems.requester : undefined}>
            <div id={`${id}-requester`}>
              <RequesterPicker kind={kind} chosen={requester} onChoose={setRequester} />
            </div>
          </Field>
          <Field label="Title" htmlFor={`${id}-subject`} error={tried ? problems.subject : undefined}>
            <Input id={`${id}-subject`} maxLength={200} value={subject} onChange={event => setSubject(event.target.value)} placeholder="Gift card not received after payment" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="About" htmlFor={`${id}-category`}>
              <Select id={`${id}-category`} value={category} onChange={event => setCategory(event.target.value as TicketCategory)}>
                {ticketCategories.map(item => (
                  <option key={item} value={item}>
                    {ticketCategoryLabels[item]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Priority" htmlFor={`${id}-priority`}>
              <Select id={`${id}-priority`} value={priority} onChange={event => setPriority(event.target.value as TicketPriority)}>
                {ticketPriorities.map(item => (
                  <option key={item} value={item}>
                    {ticketPriorityLabels[item]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="What they need" htmlFor={`${id}-message`} error={tried ? problems.message : undefined}>
            <RichTextEditor id={`${id}-message`} label="What they need" placeholder="What they told you, what you checked, and what happens next. They can read this, so never include codes, PINs or passwords." onChange={setMessage} />
          </Field>
        </Card>
        <div className="space-y-4">
          <Card className="space-y-4 p-5">
            <CardHeader title="Hand it to" description="They are told, and it shows under Assigned to me." className="px-0 pt-0 pb-0" />
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-ink">Teams</legend>
              {ticketTeams.map(team => (
                <label key={team} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-canvas">
                  <input type="checkbox" className="size-4 accent-brand-500" checked={teams.includes(team)} onChange={() => toggleTeam(team)} />
                  <span className="text-sm text-ink">{ticketTeamLabels[team]}</span>
                </label>
              ))}
            </fieldset>
            <Field label="Assign to" htmlFor={`${id}-assignee`}>
              <Select id={`${id}-assignee`} value={assignee} onChange={event => setAssignee(event.target.value)}>
                <option value="">Nobody yet</option>
                {(assignees.data?.data ?? []).map(admin => (
                  <option key={admin.id} value={admin.id}>
                    {admin.name ? `${admin.name} (${admin.email})` : admin.email}
                  </option>
                ))}
              </Select>
            </Field>
          </Card>
          <div className="flex flex-col gap-2">
            <Button type="submit" loading={state.isLoading}>
              Create ticket
            </Button>
            <Button type="button" variant="ghost" onClick={() => router.push("/support")}>
              Cancel
            </Button>
          </div>
        </div>
      </form>
    </AdminShell>
  );
}
