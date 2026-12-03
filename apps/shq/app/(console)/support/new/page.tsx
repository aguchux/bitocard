"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { User } from "lucide-react";
import { Button, Card, Field, Input, Notice, PageHeader, PeoplePicker, PersonSearch, Select, errorMessage, ticketCategoryLabels, ticketPriorityLabels } from "@bitocard/admin-ui";
import { RichTextEditor, type RichValue } from "@bitocard/ui/rich-text";
import {
  type TicketCategory,
  type TicketCustomerMatch,
  type TicketPriority,
  ticketCategories,
  ticketPriorities,
  useOpenTicketMutation,
  useTicketCustomersQuery,
  useTicketTeamQuery,
} from "@bitocard/api-client/reseller";
import { ShqShell } from "@/components/shq-shell";
import { can, useReseller } from "@/components/reseller";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Who it is for: the reseller themselves (BitoCard answers), a customer of their store (found by search; told), or one on their own systems. */
type Who = "reseller" | "store_customer" | "own_customer";
const roleNames: Record<string, string> = { owner: "Owner", admin: "Admin", developer: "Developer", finance: "Finance", support: "Support" };

const customerLines = (match: TicketCustomerMatch) => ({ title: match.name || match.email, detail: [match.email, match.phone].filter(Boolean).join(" · "), where: match.store.name });

function useCustomerMatches(words: string, skip: boolean) {
  const found = useTicketCustomersQuery(words, { skip });
  return { matches: found.data?.data, loading: found.isFetching, error: found.error };
}

function NewTicketForm() {
  const id = useId();
  const router = useRouter();
  const { user } = useReseller();
  const [open, state] = useOpenTicketMutation();
  const team = useTicketTeamQuery();
  const [who, setWho] = useState<Who>("store_customer");
  const [customer, setCustomer] = useState<TicketCustomerMatch | null>(null);
  const [category, setCategory] = useState<TicketCategory>("other");
  const [priority, setPriority] = useState<TicketPriority>("normal");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState<RichValue>({ html: "", text: "" });
  const [orderId, setOrderId] = useState("");
  const [customerReference, setCustomerReference] = useState("");
  const [assignee, setAssignee] = useState("");
  const [tagged, setTagged] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const forCustomer = who !== "reseller";
  const people = team.data?.data ?? [];

  const problems = {
    customer: who === "store_customer" && !customer ? "Choose the customer." : undefined,
    subject: subject.trim().length >= 3 ? undefined : "Give it a title of at least 3 characters.",
    message: message.text.trim().length < 3 ? "Say what is needed (at least 3 characters)." : message.text.length > 5000 ? "Keep it under 5,000 characters." : undefined,
    order: !orderId.trim() || uuid.test(orderId.trim()) ? undefined : "That is not an order ID.",
  };
  const valid = !problems.customer && !problems.subject && !problems.message && !problems.order;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!valid) return;
    const created = await open({
      requester: forCustomer ? "customer" : "reseller",
      category,
      subject: subject.trim(),
      message: message.text,
      ...(message.html ? { message_html: message.html } : {}),
      ...(orderId.trim() ? { order_id: orderId.trim() } : {}),
      ...(who === "store_customer" && customer ? { customer_id: customer.id } : {}),
      ...(who === "own_customer" && customerReference.trim() ? { customer_reference: customerReference.trim() } : {}),
      ...(forCustomer ? { priority, ...(assignee ? { assignee_id: assignee } : {}), ...(tagged.length ? { tagged_ids: tagged } : {}) } : {}),
    })
      .unwrap()
      .catch(() => null);
    if (created) router.push(`/support/${created.id}`);
  };

  return (
    <form onSubmit={submit} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]" noValidate>
      <Card className="space-y-4 p-5 sm:p-6">
        {state.error ? <Notice tone="red">{errorMessage(state.error)}</Notice> : null}
        <Field label="Who is it for?" htmlFor={`${id}-who`}>
          <Select id={`${id}-who`} value={who} onChange={event => { setWho(event.target.value as Who); setCustomer(null); }}>
            <option value="store_customer">A customer of my store (for example from WhatsApp or a call)</option>
            <option value="own_customer">A customer on my own systems</option>
            <option value="reseller">Me: a question for BitoCard</option>
          </Select>
        </Field>
        {who === "reseller" ? <Notice tone="blue">BitoCard answers your questions here, and you are told when it replies.</Notice> : null}
        {who === "own_customer" ? <Notice tone="blue">Track a question from a customer on your own systems: you answer it, and can pass it to BitoCard.</Notice> : null}
        {who === "store_customer" ? (
          <Field label="Customer" htmlFor={`${id}-customer`} error={tried ? problems.customer : undefined}>
            <div id={`${id}-customer`} className="space-y-2">
              <PersonSearch<TicketCustomerMatch>
                noun="customer"
                label="Find the customer"
                placeholder="Email, name or phone"
                chosen={customer}
                onChoose={setCustomer}
                useMatches={useCustomerMatches}
                lines={customerLines}
                icon={() => <User aria-hidden />}
              />
              <p className="text-xs text-subtle">They are told, and can read and reply to it from their account on your store.</p>
            </div>
          </Field>
        ) : null}
        <Field label="Title" htmlFor={`${id}-subject`} error={tried ? problems.subject : undefined}>
          <Input id={`${id}-subject`} maxLength={200} value={subject} onChange={event => setSubject(event.target.value)} />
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
          {forCustomer ? (
            <Field label="Priority" htmlFor={`${id}-priority`}>
              <Select id={`${id}-priority`} value={priority} onChange={event => setPriority(event.target.value as TicketPriority)}>
                {ticketPriorities.map(item => (
                  <option key={item} value={item}>
                    {ticketPriorityLabels[item]}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>
        <Field label={who === "reseller" ? "Your question" : "What they need"} htmlFor={`${id}-message`} error={tried ? problems.message : undefined}>
          <RichTextEditor
            id={`${id}-message`}
            label={who === "reseller" ? "Your question" : "What they need"}
            placeholder={who === "store_customer" ? "What they told you, what you checked, and what happens next. They can read this, so never include codes, PINs or passwords." : "What is needed, what was tried, any error seen. Never send codes, PINs or passwords."}
            onChange={setMessage}
          />
        </Field>
        <Field label="Order ID (optional)" htmlFor={`${id}-order`} error={tried ? problems.order : undefined}>
          <Input id={`${id}-order`} autoComplete="off" value={orderId} onChange={event => setOrderId(event.target.value)} />
        </Field>
        {who === "own_customer" ? (
          <Field label="Your customer reference (optional)" htmlFor={`${id}-reference`}>
            <Input id={`${id}-reference`} autoComplete="off" maxLength={200} value={customerReference} onChange={event => setCustomerReference(event.target.value)} />
          </Field>
        ) : null}
      </Card>
      <div className="space-y-4">
        {forCustomer ? (
          <Card className="space-y-4 p-5">
            <div>
              <h2 className="font-bold text-ink">Hand it to</h2>
              <p className="text-sm text-muted">Everyone chosen is told, and finds it under Assigned to me.</p>
            </div>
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
            <PeoplePicker people={people} value={tagged} onChange={setTagged} me={user?.id} roleLabel={role => roleNames[role] ?? role} />
          </Card>
        ) : null}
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
  );
}

export default function NewTicketPage() {
  const { membership } = useReseller();
  const allowed = can(membership, "admin", "support", "finance", "developer");
  return (
    <ShqShell section="support" current="/support/new" crumbs={[{ label: "Support", href: "/support" }, { label: "New ticket" }]}>
      <PageHeader title="New ticket" description="Open a ticket for a customer who reached you on WhatsApp or by phone, track one from your own systems, or ask BitoCard a question." />
      {allowed ? (
        <NewTicketForm />
      ) : (
        <Notice tone="grey" title="No access to support">
          Ask the owner to add you to the team to handle support tickets.
        </Notice>
      )}
    </ShqShell>
  );
}
