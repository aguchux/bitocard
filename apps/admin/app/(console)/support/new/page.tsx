"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Store, User } from "lucide-react";
import { Button, Card, CardHeader, Field, Input, Notice, PageHeader, PeoplePicker, PersonSearch, Select, errorMessage, ticketCategoryLabels, ticketPriorityLabels } from "@bitocard/admin-ui";
import { AdminShell, useAdmin } from "@bitocard/admin-ui/shell";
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
const roleLabel = (role: string) => (role === "super_admin" ? "Super admin" : (ticketTeamLabels[role as TicketTeam] ?? role));

/** What a match is shown as: the person or business, how to reach them, and where they are. */
function matchLines(match: TicketRequesterMatch) {
  if (match.kind === "customer") {
    return { title: match.name || match.email, detail: [match.email, match.phone].filter(Boolean).join(" · "), where: `${match.store.name}${match.store.reseller_name ? ` (${match.store.reseller_name})` : ""}${match.country ? ` · ${match.country}` : ""}` };
  }
  return { title: match.name, detail: match.owner ? [match.owner.name, match.owner.email].filter(Boolean).join(" · ") : "No owner", where: `${match.country ?? "No country"} · ${match.status}` };
}

/** Customers of every store, or resellers, found as the admin types. */
function useCustomerMatches(words: string, skip: boolean) {
  const found = useTicketRequestersQuery({ kind: "customer", q: words }, { skip });
  return { matches: found.data?.data, loading: found.isFetching, error: found.error };
}
function useResellerMatches(words: string, skip: boolean) {
  const found = useTicketRequestersQuery({ kind: "reseller", q: words }, { skip });
  return { matches: found.data?.data, loading: found.isFetching, error: found.error };
}

/**
 * Opening a ticket for a customer or reseller who reached BitoCard another way (WhatsApp, a call): who it is for, the
 * title and what they need, then the teams, admin and people it is handed to (they are told). The requester is told too,
 * and can read and reply to it from their account.
 */
export default function NewAdminTicketPage() {
  const id = useId();
  const router = useRouter();
  const admin = useAdmin();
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
  const [tagged, setTagged] = useState<string[]>([]);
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
      ...(tagged.length ? { tagged_ids: tagged } : {}),
    })
      .unwrap()
      .catch(() => null);
    if (created) router.push(`/support/${created.id}`);
  };

  const people = assignees.data?.data ?? [];
  return (
    <AdminShell section="support" current="/support" crumbs={[{ label: "Support", href: "/support" }, { label: "New ticket" }]}>
      <PageHeader title="New ticket" description="Open a ticket for a customer or reseller who reached you another way, such as WhatsApp or a call. They are told, and can read and reply to it from their account." />
      <form onSubmit={submit} noValidate className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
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
          <Field label={kindLabel[kind]} htmlFor={`${id}-requester`} error={tried ? problems.requester : undefined}>
            <div id={`${id}-requester`}>
              <PersonSearch<TicketRequesterMatch>
                key={kind}
                noun={kind}
                label={`Find the ${kind}`}
                placeholder={kind === "customer" ? "Email, name or phone" : "Business, owner’s name or email"}
                chosen={requester}
                onChoose={setRequester}
                useMatches={kind === "customer" ? useCustomerMatches : useResellerMatches}
                lines={matchLines}
                icon={match => (match.kind === "customer" ? <User aria-hidden /> : <Store aria-hidden />)}
              />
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
            <CardHeader title="Hand it to" description="Everyone chosen is told, and finds it under Assigned to me." className="px-0 pt-0 pb-0" />
            <fieldset className="space-y-1">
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
                {people.map(person => (
                  <option key={person.id} value={person.id}>
                    {person.name ? `${person.name} (${person.email})` : person.email}
                  </option>
                ))}
              </Select>
            </Field>
            <PeoplePicker people={people} value={tagged} onChange={setTagged} roleLabel={roleLabel} me={admin.id} />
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
