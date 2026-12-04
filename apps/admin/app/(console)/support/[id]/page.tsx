"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  ActionDialog,
  Button,
  Card,
  CardHeader,
  DisputeReply,
  DisputeThread,
  Field,
  KeyValue,
  Notice,
  PageHeader,
  PeoplePicker,
  QueryView,
  Select,
  Skeleton,
  StatusBadge,
  Textarea,
  TicketDrafts,
  errorMessage,
  formatDateTime,
  ticketCategoryLabels,
  ticketPriorityLabels,
  ticketSourceLabels,
  ticketStatusLabel,
} from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import { EngineeringIssue } from "@/components/engineering-issue";
import {
  type AdminTicket,
  helenAnswering,
  type TicketPriority,
  ticketPriorities,
  ticketTeamLabels,
  ticketTeams,
  useAdminTicketQuery,
  useTicketAssigneesQuery,
  useDiscardAdminTicketDraftMutation,
  useReplyAdminTicketMutation,
  useResolveAdminTicketMutation,
  useReturnTicketMutation,
  useSendAdminTicketDraftMutation,
  useUpdateAdminTicketMutation,
} from "@bitocard/api-client/admin";

const houseStoreId = "00000000-0000-4000-8000-0000000000b2";

function TicketView({ ticket, adminId, canEscalate }: { ticket: AdminTicket; adminId: string | null; canEscalate: boolean }) {
  const [reply, replyState] = useReplyAdminTicketMutation();
  const [resolve] = useResolveAdminTicketMutation();
  const [sendBack] = useReturnTicketMutation();
  const [update, updateState] = useUpdateAdminTicketMutation();
  const [sendDraft, sendState] = useSendAdminTicketDraftMutation();
  const [discardDraft] = useDiscardAdminTicketDraftMutation();
  const drafts = ticket.messages.filter(message => message.draft);
  const [resolving, setResolving] = useState(false);
  const [returning, setReturning] = useState(false);
  const [note, setNote] = useState("");
  const ours = ticket.queue === "bitocard";
  const resolved = ticket.status === "resolved";
  const returnable = ours && ticket.requester === "customer" && ticket.store_id !== houseStoreId && !resolved;
  const requester = ticket.requester === "reseller" ? "reseller" : "customer";

  return (
    <>
      <PageHeader
        title={`${ticket.reference}: ${ticket.subject}`}
        description={ours ? (resolved ? "Resolved. It reopens if the requester replies." : `${ticket.requester === "reseller" ? "A reseller’s question" : "A customer’s ticket"} for BitoCard to answer.`) : "With the store: it answers its customers. You can still read and write."}
        actions={
          !resolved ? (
            <>
              {returnable ? (
                <Button variant="secondary" onClick={() => setReturning(true)}>
                  Send back to the store
                </Button>
              ) : null}
              <Button onClick={() => setResolving(true)}>Resolve</Button>
            </>
          ) : null
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="p-5 sm:p-6">
          <CardHeader title="Messages" className="px-0 pt-0 pb-4" />
          <DisputeThread fold messages={ticket.messages.filter(message => !message.draft)} viewer="admin" requester={requester} />
          {helenAnswering(ticket.messages) ? (
            <p role="status" className="mt-3 flex items-center gap-2 text-sm text-violet-700">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Helen is looking into it…
            </p>
          ) : null}
          {drafts.length ? (
            <div className="mt-4">
              {sendState.error ? <Notice tone="red">{errorMessage(sendState.error)}</Notice> : null}
              <TicketDrafts
                drafts={drafts}
                disabled={resolved}
                onSend={async (draft, body) => Boolean(await sendDraft({ id: ticket.id, draft, ...(body !== undefined ? { body } : {}) }).unwrap().catch(() => null))}
                onDiscard={async draft => Boolean(await discardDraft({ id: ticket.id, draft }).unwrap().catch(() => null))}
              />
            </div>
          ) : null}
          {!resolved ? (
            <div className="mt-5 border-t border-line pt-5">
              <DisputeReply
                rich
                error={replyState.error ? errorMessage(replyState.error) : null}
                onSend={async (body, visibility, html) => Boolean(await reply({ id: ticket.id, body, ...(html ? { body_html: html } : {}), visibility }).unwrap().catch(() => null))}
                hint="Write @Helen to ask Helen about this ticket (or to draft a reply): the question and her answer stay with BitoCard’s team."
              />
            </div>
          ) : null}
        </Card>
        <div className="space-y-4">
          <Card className="p-5">
            <KeyValue
              items={[
                { label: "Status", value: <StatusBadge status={ticket.status} label={ours ? ticketStatusLabel(ticket.status, true) : "With the store"} /> },
                { label: "From", value: ticket.requester === "reseller" ? "Reseller" : (ticket.customer_reference ?? "Customer") },
                { label: "Reseller", value: <AppLink href={`/resellers/${ticket.reseller_id}`} className="font-semibold text-brand-600 hover:underline">View reseller</AppLink> },
                { label: "About", value: ticketCategoryLabels[ticket.category] },
                { label: "Opened from", value: ticketSourceLabels[ticket.source] },
                ...(ticket.order_id ? [{ label: "Order", value: <AppLink href={`/orders/${ticket.order_id}`} className="font-semibold text-brand-600 hover:underline">View order</AppLink> }] : []),
                ...(ticket.escalated_at ? [{ label: "Passed to BitoCard", value: formatDateTime(ticket.escalated_at) }] : []),
                { label: "Mode", value: ticket.mode === "test" ? "Sandbox" : "Live" },
                { label: "Opened", value: formatDateTime(ticket.created_at) },
              ]}
            />
          </Card>
          <EngineeringIssue ticket={ticket} canEscalate={canEscalate} />
          {ours ? (
            <Card className="space-y-3 p-5">
              <CardHeader title="Handling" className="px-0 pt-0 pb-1" />
              {updateState.error ? <Notice tone="red">{errorMessage(updateState.error)}</Notice> : null}
              <Field label="Priority" htmlFor="ticket-priority">
                <Select id="ticket-priority" value={ticket.priority} onChange={event => void update({ id: ticket.id, priority: event.target.value as TicketPriority })}>
                  {ticketPriorities.map(item => (
                    <option key={item} value={item}>
                      {ticketPriorityLabels[item]}
                    </option>
                  ))}
                </Select>
              </Field>
              <AssignTo ticket={ticket} onChange={value => void update({ id: ticket.id, assignee_id: value || null })} />
              {adminId ? (
                <Button variant="secondary" size="sm" onClick={() => void update({ id: ticket.id, assignee_id: ticket.assignee_id === adminId ? null : adminId })}>
                  {ticket.assignee_id === adminId ? "Unassign me" : ticket.assignee_id ? "Take it over" : "Assign to me"}
                </Button>
              ) : null}
              <TagAdmins ticket={ticket} me={adminId} onChange={ids => void update({ id: ticket.id, tagged_ids: ids })} />
              <fieldset className="space-y-1">
                <legend className="text-sm font-semibold text-ink">Teams</legend>
                {ticketTeams.map(team => {
                  const on = (ticket.teams ?? []).includes(team);
                  return (
                    <label key={team} className="flex min-h-9 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-canvas">
                      <input
                        type="checkbox"
                        className="size-4 accent-brand-500"
                        checked={on}
                        onChange={() => void update({ id: ticket.id, teams: on ? (ticket.teams ?? []).filter(item => item !== team) : [...(ticket.teams ?? []), team] })}
                      />
                      <span className="text-sm text-ink">{ticketTeamLabels[team]}</span>
                    </label>
                  );
                })}
              </fieldset>
            </Card>
          ) : null}
        </div>
      </div>
      <ActionDialog
        open={resolving}
        onClose={() => {
          setResolving(false);
          setNote("");
        }}
        title="Resolve this ticket"
        description="The requester is told. If they reply, it reopens."
        confirmLabel="Resolve"
        requireReason={false}
        onConfirm={async () => {
          await resolve({ id: ticket.id, ...(note.trim() ? { note: note.trim() } : {}) }).unwrap();
          setNote("");
        }}
      >
        <Field label="Last message to the requester (optional)" htmlFor="resolve-note">
          <Textarea id="resolve-note" rows={3} maxLength={5000} value={note} onChange={event => setNote(event.target.value)} />
        </Field>
      </ActionDialog>
      <ActionDialog
        open={returning}
        onClose={() => {
          setReturning(false);
          setNote("");
        }}
        title="Send back to the store"
        description="The store answers its customer from here. Your note is for the store only; the customer never sees it."
        confirmLabel="Send back"
        requireReason={false}
        onConfirm={async () => {
          await sendBack({ id: ticket.id, note: note.trim() }).unwrap();
          setNote("");
        }}
      >
        <Field label="Note for the store" htmlFor="return-note" hint="At least 3 characters.">
          <Textarea id="return-note" rows={3} maxLength={5000} value={note} onChange={event => setNote(event.target.value)} />
        </Field>
      </ActionDialog>
    </>
  );
}

export default function SupportTicketPage() {
  const { id } = useParams<{ id: string }>();
  const admin = useAdmin();
  const [fast, setFast] = useState(false);
  // While Helen is answering an @Helen, check every few seconds until her note comes.
  const query = useAdminTicketQuery(id, { pollingInterval: fast ? 3_000 : 30_000, skipPollingIfUnfocused: true });
  const answering = query.data ? helenAnswering(query.data.messages) : false;
  if (answering !== fast) setFast(answering);
  return (
    <AdminShell section="support" current="/support" crumbs={[{ label: "Support", href: "/support" }, { label: query.data?.reference ?? "Ticket" }]}>
      <QueryView query={query} loading={<Skeleton className="h-96 w-full" />}>
        {ticket => <TicketView ticket={ticket} adminId={admin.id} canEscalate={can(admin, "operations")} />}
      </QueryView>
    </AdminShell>
  );
}

/** The admin the ticket is assigned to, chosen from BitoCard's team. */
function AssignTo({ ticket, onChange }: { ticket: AdminTicket; onChange: (id: string) => void }) {
  const assignees = useTicketAssigneesQuery();
  const list = assignees.data?.data ?? [];
  return (
    <Field label="Assigned to" htmlFor="ticket-assignee">
      <Select id="ticket-assignee" value={ticket.assignee_id ?? ""} onChange={event => onChange(event.target.value)}>
        <option value="">Nobody</option>
        {ticket.assignee_id && !list.some(admin => admin.id === ticket.assignee_id) ? <option value={ticket.assignee_id}>Someone no longer on the team</option> : null}
        {list.map(admin => (
          <option key={admin.id} value={admin.id}>
            {admin.name ? `${admin.name} (${admin.email})` : admin.email}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** BitoCard's admins tagged on the ticket: each newly tagged is told. */
function TagAdmins({ ticket, me, onChange }: { ticket: AdminTicket; me: string | null | undefined; onChange: (ids: string[]) => void }) {
  const assignees = useTicketAssigneesQuery();
  return <PeoplePicker people={assignees.data?.data ?? []} value={ticket.tagged_ids ?? []} onChange={onChange} me={me} roleLabel={role => (role === "super_admin" ? "Super admin" : (ticketTeamLabels[role as keyof typeof ticketTeamLabels] ?? role))} />;
}
