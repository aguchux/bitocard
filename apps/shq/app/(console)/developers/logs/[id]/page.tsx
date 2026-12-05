"use client";

import { useParams } from "next/navigation";
import { ArrowRight, CheckCircle2, CircleAlert, Lightbulb, RotateCw, Webhook } from "lucide-react";
import { Badge, Card, CardHeader, ErrorState, errorMessage, formatDateTime, formatRelative, KeyValue, Notice, PageHeader, Skeleton, StatusBadge } from "@bitocard/admin-ui";
import { AppLink } from "@bitocard/admin-ui/shell";
import { type ApiRequestDetail, type ApiRequestSummary, useApiRequestQuery } from "@bitocard/api-client/reseller";
import { ShqShell } from "@/components/shq-shell";
import { can, useReseller } from "@/components/reseller";
import { CopyButton, MethodTag, StatusCode } from "../../developer-parts";

const retryText: Record<ApiRequestDetail["explanation"]["retry"], string> = {
  no: "No need to retry.",
  safe: "Safe to retry: nothing happened.",
  same_key: "Retry with the same Idempotency-Key: you will never be charged twice.",
  after_fix: "Fix the request first, then send it with a new Idempotency-Key.",
};

function Json({ title, value }: { title: string; value: unknown }) {
  const text = value === undefined || value === null ? "" : JSON.stringify(value, null, 2);
  return (
    <Card className="min-w-0">
      <CardHeader title={title} actions={text ? <CopyButton value={text} label="Copy" /> : undefined} />
      <div className="px-5 pb-5 sm:px-6">
        {text ? (
          <pre className="max-h-[28rem] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-100">{text}</pre>
        ) : (
          <p className="text-sm text-muted">No body.</p>
        )}
      </div>
    </Card>
  );
}

/** A short list of other calls (the same Idempotency-Key, or about the same object), each opening its own page. */
function CallList({ calls, empty }: { calls: ApiRequestSummary[]; empty: string }) {
  if (!calls.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-line">
      {calls.map(call => (
        <li key={call.id}>
          <AppLink href={`/developers/logs/${call.id}`} className="flex items-center gap-3 py-2.5 text-sm hover:bg-canvas">
            <StatusCode status={call.status} />
            <MethodTag method={call.method} />
            <span className="min-w-0 flex-1 truncate font-mono text-xs">{call.path}</span>
            {call.replayed ? <Badge tone="grey">Replayed</Badge> : null}
            <span className="shrink-0 text-xs text-muted">{formatRelative(call.created_at)}</span>
          </AppLink>
        </li>
      ))}
    </ul>
  );
}

/** What the call led to: the order's steps, the events it caused and their webhook deliveries. */
function Trace({ trace }: { trace: NonNullable<ApiRequestDetail["trace"]> }) {
  return (
    <Card>
      <CardHeader title="What happened next" description="The object this call created or read, followed through BitoCard: its steps, the events it caused and each webhook delivery." />
      <div className="space-y-6 px-5 pb-5 sm:px-6">
        {trace.order ? (
          <section>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold text-ink">Order: {trace.order.product}</h3>
              <StatusBadge status={trace.order.status} />
              {trace.order.simulate ? <Badge tone="amber">Simulated {trace.order.simulate}</Badge> : null}
              <AppLink href={`/orders/${trace.order.id}`} className="ml-auto inline-flex items-center gap-1 text-sm font-semibold text-brand-600 hover:underline">
                Open order <ArrowRight className="size-4" aria-hidden />
              </AppLink>
            </div>
            {trace.order.failure_reason ? (
              <div className="mt-3">
                <Notice tone="red" title="Why it failed">
                  {trace.order.failure_reason}
                </Notice>
              </div>
            ) : null}
            <ol className="mt-3 space-y-2 border-l-2 border-line pl-4 text-sm">
              <li>
                <span className="font-medium">Placed</span> <span className="text-muted">{formatDateTime(trace.order.created_at)}</span>
              </li>
              {trace.order.steps.map((step, index) => (
                <li key={`${step.at}-${index}`}>
                  <span className="font-medium">{step.action === "place" ? "Sent for fulfilment" : "Status checked"}</span>: <span className={step.outcome === "failed" ? "text-red-700" : step.outcome === "completed" ? "text-emerald-700" : "text-amber-700"}>{step.outcome}</span>{" "}
                  <span className="text-muted">{formatDateTime(step.at)}</span>
                </li>
              ))}
              {trace.order.completed_at ? (
                <li>
                  <span className="font-medium text-emerald-700">Delivered</span> <span className="text-muted">{formatDateTime(trace.order.completed_at)}</span>
                </li>
              ) : null}
            </ol>
          </section>
        ) : null}
        <section>
          <h3 className="font-semibold text-ink">Events and webhooks</h3>
          {trace.events.length ? (
            <ul className="mt-3 space-y-3">
              {trace.events.map(event => (
                <li key={event.id} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <code className="font-mono font-semibold">{event.type}</code>
                    <span className="text-xs text-muted">{formatDateTime(event.created_at)}</span>
                  </div>
                  {event.deliveries.length ? (
                    <ul className="mt-2 space-y-1.5 text-xs">
                      {event.deliveries.map(delivery => (
                        <li key={delivery.endpoint_id} className="flex flex-wrap items-center gap-2">
                          <Webhook className="size-3.5 text-subtle" aria-hidden />
                          <AppLink href={`/developers/webhooks/${delivery.endpoint_id}`} className="max-w-xs truncate font-mono hover:underline">
                            {delivery.url}
                          </AppLink>
                          <StatusBadge status={delivery.status} />
                          <span className="text-muted">
                            {`${delivery.attempts} attempt${delivery.attempts === 1 ? "" : "s"}`}
                            {delivery.last_response_status ? ` · answered ${delivery.last_response_status}` : ""}
                          </span>
                          {delivery.last_error ? <span className="text-red-700">{delivery.last_error}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-xs text-muted">No webhook endpoint was listening for this event.</p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted">No events about it yet.</p>
          )}
        </section>
      </div>
    </Card>
  );
}

/** One sandbox call in full: what was sent and answered, why it ended so and what to do, and what followed. */
export default function ApiLogPage() {
  const { id } = useParams<{ id: string }>();
  const { membership } = useReseller();
  const allowed = can(membership, "admin", "developer");
  const query = useApiRequestQuery(id, { skip: !allowed });
  const log = query.data;
  const failed = log ? log.status >= 400 : false;

  return (
    <ShqShell section="developers" current="/developers/logs" crumbs={[{ label: "Developers", href: "/developers" }, { label: "API logs", href: "/developers/logs" }, { label: "Call" }]}>
      {!allowed ? (
        <Notice tone="grey" title="Owners, admins and developers only">
          Your role cannot see the developer tools.
        </Notice>
      ) : query.isError && !log ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : !log ? (
        <Skeleton className="h-96 w-full rounded-2xl" />
      ) : (
        <>
          <PageHeader
            title={
              <span className="flex min-w-0 flex-wrap items-center gap-3">
                <StatusCode status={log.status} />
                <MethodTag method={log.method} />
                <span className="min-w-0 break-all font-mono text-lg">{log.path}</span>
              </span>
            }
            description={`${formatDateTime(log.created_at)} · ${log.duration_ms} ms · ${log.via === "docs_token" ? "the docs' Try it" : `key ${log.api_key?.name ?? "removed"}`}`}
          />

          <Card className={failed ? "border-red-200" : "border-emerald-200"}>
            <div className="flex gap-4 p-5 sm:p-6">
              {failed ? <CircleAlert className="size-6 shrink-0 text-red-600" aria-hidden /> : <CheckCircle2 className="size-6 shrink-0 text-emerald-600" aria-hidden />}
              <div className="min-w-0 space-y-2 text-sm">
                <p className="font-semibold text-ink">{log.explanation.summary}</p>
                {log.error?.message ? <p className="text-ink">{log.error.message}</p> : null}
                <p>
                  <span className="font-semibold">What caused it: </span>
                  {log.explanation.cause}
                </p>
                <p className="flex gap-2">
                  <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden />
                  <span>
                    <span className="font-semibold">What to do: </span>
                    {log.explanation.fix}
                  </span>
                </p>
                <p className="flex gap-2 text-muted">
                  <RotateCw className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {retryText[log.explanation.retry]}
                </p>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Request" />
            <div className="px-5 pb-5 sm:px-6">
              <KeyValue
                items={[
                  { label: "Request ID", value: <span className="inline-flex items-center gap-2 break-all font-mono text-xs">{log.request_id} <CopyButton value={log.request_id} label="Copy" /></span> },
                  { label: "Endpoint", value: <span className="font-mono text-xs">{log.route ?? log.path}</span> },
                  { label: "Idempotency-Key", value: log.idempotency_key ? <span className="break-all font-mono text-xs">{log.idempotency_key}</span> : "—" },
                  { label: "Replayed", value: log.replayed ? "Yes: the stored answer to the first request with this key" : "No" },
                  { label: "Error", value: log.error ? <span className="font-mono text-xs">{`${log.error.type ?? ""} · ${log.error.code}${log.error.param ? ` (${log.error.param})` : ""}`}</span> : "—" },
                  { label: "Object", value: log.object_id ? <span className="break-all font-mono text-xs">{`${log.object_type} ${log.object_id}`}</span> : "—" },
                  { label: "User agent", value: <span className="break-all text-xs">{log.user_agent ?? "—"}</span> },
                ]}
              />
              <p className="mt-3 text-xs text-muted">Codes, PINs, keys, secrets and order page links are removed before calls are kept.</p>
            </div>
          </Card>

          <div className="grid gap-4 xl:grid-cols-2">
            <Json title="Request body" value={log.request_body} />
            <Json title="Response body" value={log.response_body} />
          </div>

          {log.trace ? <Trace trace={log.trace} /> : null}

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader title="Retries with the same Idempotency-Key" />
              <div className="px-5 pb-5 sm:px-6">
                <CallList calls={log.retries} empty={log.idempotency_key ? "No other call used this key." : "This call had no Idempotency-Key."} />
              </div>
            </Card>
            <Card>
              <CardHeader title="Other calls about the same object" />
              <div className="px-5 pb-5 sm:px-6">
                <CallList calls={log.related} empty="No other calls about it." />
              </div>
            </Card>
          </div>
        </>
      )}
    </ShqShell>
  );
}
