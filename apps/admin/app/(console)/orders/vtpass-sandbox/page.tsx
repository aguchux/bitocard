"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Copy, Play, RefreshCw } from "lucide-react";
import { Button, Card, CardHeader, DataTable, errorMessage, Field, formatDateTime, formatRelative, Input, Notice, PageHeader, Select, StatusBadge } from "@bitocard/admin-ui";
import { AdminShell, AppLink } from "@bitocard/admin-ui/shell";
import {
  useVtpassSandboxQuery,
  useVtpassSandboxRequeryMutation,
  useVtpassSandboxRunMutation,
  useVtpassSandboxVariationsQuery,
  vtpassSandboxReport,
  vtpassScenarioLabels,
  type VtpassSandboxOverview,
  type VtpassSandboxRun,
  type VtpassSandboxService,
  type VtpassSandboxTest,
  type VtpassScenario,
} from "@bitocard/api-client/admin";

/** VTpass's statuses on the badges' colours. */
function tone(status: string) {
  if (["delivered", "successful", "success"].includes(status)) return "active";
  if (["failed", "reversed", "ERROR"].includes(status)) return "failed";
  return "pending";
}

/**
 * Orders > VTpass sandbox tests: one request per service on VTpass's integration form and per sandbox scenario
 * (successful, pending, unexpected response, no response, timeout, failed), each kept with its request_id, and the
 * list to send VTpass before going live.
 */
export default function VtpassSandboxPage() {
  const overview = useVtpassSandboxQuery();
  const data = overview.data;
  return (
    <AdminShell section="orders" current="/orders/vtpass-sandbox" crumbs={[{ label: "Orders", href: "/orders" }, { label: "VTpass sandbox tests" }]}>
      <PageHeader
        title="VTpass sandbox tests"
        description="Requests to VTpass’s sandbox for every service and scenario, each with the request ID VTpass asks for before going live."
        actions={<Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => overview.refetch()} loading={overview.isFetching}>Refresh</Button>}
      />
      {overview.error && !data ? <Notice tone="red" title="Could not load">{errorMessage(overview.error)}</Notice> : null}
      {data && !data.sandbox ? (
        <Notice tone="amber" title="VTpass is live">
          These tests run only against VTpass’s sandbox. Turn on Sandbox and save the sandbox API key, public key and secret key in <AppLink href="/settings/integrations" className="font-semibold underline">Settings &gt; Integrations &gt; VTpass</AppLink>. Switch it off again before going live.
        </Notice>
      ) : null}
      {data?.sandbox && !data.configured ? <Notice tone="amber" title="Not set up yet">Save VTpass’s sandbox API key, public key and secret key in Settings &gt; Integrations &gt; VTpass.</Notice> : null}
      {data?.sandbox && data.configured ? (
        <>
          <Notice title="Before you start">Every product is off on a new VTpass sandbox account: switch on each service under Product Settings in VTpass’s sandbox profile, or it answers that the product is not available.</Notice>
          <RunCard data={data} />
        </>
      ) : null}
      {data ? <Coverage data={data} /> : null}
      {data ? <Runs data={data} /> : null}
    </AdminShell>
  );
}

function RunCard({ data }: { data: VtpassSandboxOverview }) {
  const [run, state] = useVtpassSandboxRunMutation();
  const [key, setKey] = useState(data.services[0]?.key ?? "");
  const service = data.services.find(item => item.key === key);
  const [scenario, setScenario] = useState<VtpassScenario>("success");
  const [variation, setVariation] = useState("");
  const [amount, setAmount] = useState("");
  const [meterType, setMeterType] = useState<"prepaid" | "postpaid">("prepaid");
  const [subscription, setSubscription] = useState<"change" | "renew">("change");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [batch, setBatch] = useState<{ done: number; total: number; failed: number } | null>(null);
  const hasPlans = service && !["airtime", "electricity", "foreign"].includes(service.kind);
  const plans = useVtpassSandboxVariationsQuery(key, { skip: !hasPlans });
  const groups = useMemo(() => [...new Set(data.services.map(item => item.group))], [data.services]);

  const options = (target: VtpassSandboxService, chosen: VtpassScenario): VtpassSandboxRun => ({
    service: target.key,
    scenario: chosen,
    ...(target.key === key && variation ? { variation_code: variation } : {}),
    ...(target.key === key && amount ? { amount: Number(amount) } : {}),
    ...(target.kind === "electricity" ? { meter_type: target.key === key ? meterType : "prepaid" } : {}),
    ...(target.kind === "tv" ? { subscription_type: target.key === key ? subscription : "change" } : {}),
    ...(target.key === key && email && (target.kind === "smile" || target.kind === "foreign") ? { email } : {}),
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!service) return;
    setError(null);
    setDone(null);
    try {
      const test = await run(options(service, scenario)).unwrap();
      setDone(`Sent: request ID ${test.request_id} · ${[test.response_code, test.status].filter(Boolean).join(" ")}`);
    } catch (problem) {
      setError(errorMessage(problem));
    }
  };

  /** Runs one after another, so VTpass's sandbox is never flooded and each request ID is its own minute's. */
  const runMany = async (jobs: VtpassSandboxRun[]) => {
    setError(null);
    setDone(null);
    let failed = 0;
    setBatch({ done: 0, total: jobs.length, failed: 0 });
    for (const [index, job] of jobs.entries()) {
      try {
        await run(job).unwrap();
      } catch {
        failed += 1;
      }
      setBatch({ done: index + 1, total: jobs.length, failed });
    }
    setDone(`Sent ${jobs.length - failed} of ${jobs.length}.${failed ? ` ${failed} could not be sent: see the message on each below.` : ""}`);
    setBatch(null);
  };

  return (
    <Card>
      <CardHeader title="Run a test" description="Sends one request with VTpass’s sandbox number for the scenario. Timeouts and no-response cases may take a while; requery them below." />
      <form className="grid gap-3 p-5 sm:grid-cols-2 sm:p-6" onSubmit={submit}>
        <Field label="Service" htmlFor="vt-service">
          <Select
            id="vt-service"
            value={key}
            onChange={event => {
              setKey(event.target.value);
              setVariation("");
              setAmount("");
              setScenario("success");
            }}
          >
            {groups.map(group => (
              <optgroup key={group} label={group}>
                {data.services.filter(item => item.group === group).map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label="Scenario" htmlFor="vt-scenario">
          <Select id="vt-scenario" value={scenario} onChange={event => setScenario(event.target.value as VtpassScenario)}>
            {(service?.scenarios ?? []).map(item => <option key={item} value={item}>{vtpassScenarioLabels[item]}</option>)}
          </Select>
        </Field>
        {hasPlans ? (
          <Field label="Plan" htmlFor="vt-plan" hint={plans.error ? errorMessage(plans.error) : "Leave as the first to let BitoCard choose."}>
            <Select id="vt-plan" value={variation} onChange={event => setVariation(event.target.value)}>
              <option value="">First listed</option>
              {(plans.data?.data ?? []).map(item => <option key={item.code} value={item.code}>{`${item.name} · ₦${item.amount.toLocaleString("en-NG")}`}</option>)}
            </Select>
          </Field>
        ) : null}
        {service?.kind === "electricity" ? (
          <Field label="Meter type" htmlFor="vt-meter">
            <Select id="vt-meter" value={meterType} onChange={event => setMeterType(event.target.value as typeof meterType)}>
              <option value="prepaid">Prepaid</option>
              <option value="postpaid">Postpaid</option>
            </Select>
          </Field>
        ) : null}
        {service?.kind === "tv" ? (
          <Field label="Subscription" htmlFor="vt-subscription">
            <Select id="vt-subscription" value={subscription} onChange={event => setSubscription(event.target.value as typeof subscription)}>
              <option value="change">Change or new bouquet</option>
              <option value="renew">Renew</option>
            </Select>
          </Field>
        ) : null}
        {service?.kind === "smile" || service?.kind === "foreign" ? (
          <Field label="Email" htmlFor="vt-email" hint={service.kind === "smile" ? "The Smile sandbox email from VTpass’s documentation (default tester@sandbox.com)." : "Default sandbox@bitocard.com."}>
            <Input id="vt-email" type="email" value={email} onChange={event => setEmail(event.target.value)} />
          </Field>
        ) : null}
        <Field label="Amount (₦)" htmlFor="vt-amount" hint="Leave empty for the plan’s price or a small default.">
          <Input id="vt-amount" inputMode="numeric" value={amount} onChange={event => setAmount(event.target.value.replace(/\D/g, ""))} />
        </Field>
        <div className="space-y-3 sm:col-span-2">
          {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
          {done ? <p role="status" className="text-sm text-green-700">{done}</p> : null}
          {batch ? <p role="status" className="text-sm text-muted">{`Sending ${batch.done} of ${batch.total}…`}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" icon={<Play className="size-4" aria-hidden />} loading={state.isLoading && !batch} disabled={!service || Boolean(batch)}>Send request</Button>
            <Button type="button" variant="secondary" disabled={!service || Boolean(batch)} onClick={() => service && runMany(service.scenarios.map(item => options(service, item)))}>Every scenario for this service</Button>
            <Button type="button" variant="secondary" disabled={Boolean(batch)} onClick={() => runMany(data.services.map(item => options(item, "success")))}>Every service: successful</Button>
          </div>
        </div>
      </form>
    </Card>
  );
}

/** Each service against each scenario, with the latest request ID sent for it. */
function Coverage({ data }: { data: VtpassSandboxOverview }) {
  const [copied, setCopied] = useState(false);
  const latest = (service: string, scenario: VtpassScenario) => data.tests.find(test => test.service === service && test.scenario === scenario && test.status !== "ERROR");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(vtpassSandboxReport(data.services, data.tests));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  const done = data.services.filter(service => latest(service.key, "success")).length;
  return (
    <Card>
      <CardHeader
        title="Request IDs for VTpass"
        description={`${done} of ${data.services.length} services have a successful request. Copy the list to send VTpass.`}
        actions={<Button variant="secondary" icon={<Copy className="size-4" aria-hidden />} onClick={copy} disabled={!data.tests.length}>{copied ? "Copied" : "Copy request IDs"}</Button>}
      />
      <DataTable
        caption="VTpass sandbox coverage"
        rows={data.services}
        rowKey={row => row.key}
        searchable={false}
        columns={[
          { key: "service", header: "Service", cell: row => <div className="space-y-0.5"><p className="font-semibold">{row.label}</p><p className="text-xs text-muted">{`${row.group} · ${row.service_id}`}</p></div> },
          {
            key: "scenarios",
            header: "Scenarios",
            cell: row => (
              <ul className="flex flex-wrap gap-1.5">
                {row.scenarios.map(scenario => {
                  const test = latest(row.key, scenario);
                  return (
                    <li key={scenario} className={`rounded border px-2 py-1 text-xs ${test ? "border-green-200 bg-green-50" : "border-line text-muted"}`}>
                      <span className="font-semibold">{vtpassScenarioLabels[scenario]}</span>
                      {test ? <span className="block font-mono">{test.request_id}</span> : <span className="block">Not run</span>}
                    </li>
                  );
                })}
              </ul>
            ),
          },
        ]}
      />
    </Card>
  );
}

function Runs({ data }: { data: VtpassSandboxOverview }) {
  const [requery, state] = useVtpassSandboxRequeryMutation();
  const summary = (row: VtpassSandboxTest) =>
    Object.entries(row.details)
      .filter(([, value]) => value !== null && typeof value !== "object")
      .map(([key, value]) => `${key.replaceAll("_", " ")} ${String(value)}`)
      .join(" · ");
  return (
    <Card>
      <CardHeader title="Every request" description="Newest first, with VTpass’s answer. Requery asks VTpass again by the request ID." />
      <DataTable
        caption="VTpass sandbox requests"
        rows={data.tests}
        rowKey={row => row.id}
        empty="No requests yet."
        columns={[
          { key: "service", header: "Service", cell: row => <div className="space-y-0.5"><p className="font-semibold">{`${row.label} · ${row.scenario_label}`}</p><p className="text-xs text-muted">{summary(row)}</p></div> },
          { key: "request", header: "Request ID", cell: row => <div className="space-y-0.5"><p className="break-all font-mono text-xs">{row.request_id}</p>{row.transaction_id ? <p className="font-mono text-xs text-muted">{`VTpass ${row.transaction_id}`}</p> : null}</div> },
          { key: "status", header: "Answer", cell: row => <div className="space-y-0.5"><StatusBadge status={tone(row.status)} label={[row.response_code, row.status].filter(Boolean).join(" ")} />{row.response_description || row.note ? <p className="max-w-56 text-xs text-muted">{row.note ?? row.response_description}</p> : null}</div> },
          { key: "sent", header: "Sent", hideOnMobile: true, cell: row => <span title={formatDateTime(row.created_at)}>{formatRelative(row.created_at)}</span> },
          { key: "requery", header: "", cell: row => <Button size="sm" variant="secondary" onClick={() => requery(row.id)} loading={state.isLoading && state.originalArgs === row.id}>Requery</Button> },
        ]}
      />
    </Card>
  );
}
