"use client";

import { useState } from "react";
import { Ban, Bot, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge, Card, CardHeader, DataTable, errorMessage, formatDateTime, formatNumber, Notice, PageHeader, Select, Skeleton, StatCard, Tabs, Toggle, type Column } from "@bitocard/admin-ui";
import { AdminShell, can, useAdmin } from "@bitocard/admin-ui/shell";
import { type HumanCheckReport, type HumanEventKind, type HumanSurfaceKey, useHumanCheckReportQuery, useUpdateHumanCheckSettingsMutation } from "@bitocard/api-client/admin";

const surfaceLabels: Record<HumanSurfaceKey, string> = {
  customer_signin: "Customer sign-in (bitocard.com and stores)",
  customer_signup: "Customer sign-up",
  reseller_signin: "Seller HQ sign-in",
  reseller_signup: "Seller HQ sign-up",
};

const kindLabels: Record<HumanEventKind, string> = {
  issued: "Puzzle shown",
  passed: "Solved",
  failed: "Wrong try",
  locked: "Failed three times",
  used: "Signed in or up",
  missing: "Refused: no check",
  invalid: "Refused: bad or used token",
  app_exempt: "App (exempt)",
};

const kindTone = (kind: HumanEventKind) => (kind === "passed" || kind === "used" ? "green" : kind === "failed" || kind === "app_exempt" || kind === "issued" ? "grey" : "red");

type Event = HumanCheckReport["events"][number];

/**
 * Settings > Bot protection: BitoCard's own human check (a typed code) before signing in and up. Operations switch
 * it per form and the app's exemption; everyone sees what it saw: codes shown and passed, failures, sign-ins refused
 * without one, the addresses failing most and every event.
 */
export default function BotProtectionPage() {
  const admin = useAdmin();
  const editable = can(admin, "operations");
  const [hours, setHours] = useState("24");
  const [kind, setKind] = useState<HumanEventKind | "all">("all");
  const [ip, setIp] = useState<string | null>(null);
  const report = useHumanCheckReportQuery({ hours: Number(hours), ...(kind === "all" ? {} : { kind }), ...(ip ? { ip } : {}) });
  const [update, updateState] = useUpdateHumanCheckSettingsMutation();
  const data = report.data;

  const columns: Array<Column<Event>> = [
    { key: "when", header: "When", cell: row => <span className="text-sm">{formatDateTime(row.created_at)}</span> },
    { key: "kind", header: "What", cell: row => <Badge tone={kindTone(row.kind)}>{kindLabels[row.kind] ?? row.kind}</Badge> },
    { key: "surface", header: "Where", hideOnMobile: true, cell: row => <span className="text-sm">{surfaceLabels[row.surface] ?? row.surface}</span> },
    {
      key: "who",
      header: "Who",
      cell: row => (
        <div className="min-w-0 text-sm">
          {row.email ? <p className="truncate font-medium">{row.email}</p> : null}
          {row.ip ? (
            <button type="button" className="font-mono text-xs text-blue-600 hover:underline" onClick={() => setIp(row.ip)}>
              {row.ip}
            </button>
          ) : null}
          {row.user_agent ? <p className="truncate text-xs text-muted" title={row.user_agent}>{row.user_agent}</p> : null}
        </div>
      ),
    },
    { key: "detail", header: "Detail", hideOnMobile: true, cell: row => <span className="text-xs text-muted">{row.detail ?? "—"}</span> },
  ];

  return (
    <AdminShell section="settings" current="/settings/bot-protection" crumbs={[{ label: "Settings", href: "/settings" }, { label: "Bot protection" }]}>
      <PageHeader
        title="Bot protection"
        description="BitoCard's own human check: random characters drawn by the API as a picture, typed before signing in and up. Bots that cannot read them never reach an account, and everything it sees is recorded here."
        actions={
          <Select value={hours} onChange={event => setHours(event.target.value)} className="w-auto" aria-label="Period">
            <option value="1">Last hour</option>
            <option value="24">Last 24 hours</option>
            <option value="168">Last 7 days</option>
            <option value="720">Last 30 days</option>
          </Select>
        }
      />

      {!data && report.isLoading ? <Skeleton className="h-64 w-full" /> : null}
      {report.error && !data ? <Notice tone="red">{errorMessage(report.error)}</Notice> : null}

      {data ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Puzzles shown" value={formatNumber(data.counts.issued)} icon={<Bot className="size-5" aria-hidden />} />
            <StatCard label="Solved" value={formatNumber(data.counts.passed)} icon={<ShieldCheck className="size-5" aria-hidden />} footer={<p className="text-xs text-muted">{data.counts.pass_rate === null ? "No tries yet" : `${data.counts.pass_rate}% of tries`}</p>} />
            <StatCard label="Failed" icon={<ShieldAlert className="size-5" aria-hidden />} value={formatNumber(data.counts.failed + data.counts.locked)} footer={<p className="text-xs text-muted">{`${formatNumber(data.counts.locked)} gave up after three`}</p>} />
            <StatCard label="Refused without the check" icon={<Ban className="size-5" aria-hidden />} value={formatNumber(data.counts.missing + data.counts.invalid)} footer={<p className="text-xs text-muted">Scripts calling sign-in directly</p>} />
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Where it is asked" description="Switched off, a form signs in or up without the check. Changes are recorded in Activity." />
              <ul className="divide-y divide-line px-5 pb-3 sm:px-6">
                {(Object.keys(surfaceLabels) as HumanSurfaceKey[]).map(surface => {
                  const stats = data.surfaces.find(item => item.surface === surface);
                  return (
                    <li key={surface} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <p className="font-medium">{surfaceLabels[surface]}</p>
                        <p className="text-xs text-muted">{stats ? `${stats.issued} shown · ${stats.passed} solved · ${stats.failed} failed · ${stats.refused} refused · ${stats.used} signed in or up` : "—"}</p>
                      </div>
                      <Toggle label={surfaceLabels[surface]} checked={data.settings[surface]} disabled={!editable || updateState.isLoading} onChange={value => void update({ [surface]: value })} />
                    </li>
                  );
                })}
                <li className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="font-medium">Let BitoCard&rsquo;s mobile app through</p>
                    <p className="text-xs text-muted">The app has no check yet. While this is on, requests that say they come from it skip the check; anyone can claim that, so switch it off once the app has the check.</p>
                  </div>
                  <Toggle label="Let BitoCard's mobile app through" checked={data.settings.app_exempt} disabled={!editable || updateState.isLoading} onChange={value => void update({ app_exempt: value })} />
                </li>
              </ul>
              {updateState.error ? (
                <div className="px-5 pb-4 sm:px-6">
                  <Notice tone="red">{errorMessage(updateState.error)}</Notice>
                </div>
              ) : null}
            </Card>

            <Card>
              <CardHeader title="Addresses to watch" description="Most failures and refusals in the period." />
              <ul className="divide-y divide-line px-5 pb-3 sm:px-6">
                {data.suspicious_addresses.map(item => (
                  <li key={item.ip ?? "unknown"} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <button type="button" className="font-mono text-blue-600 hover:underline" onClick={() => setIp(item.ip)}>
                      {item.ip ?? "unknown"}
                    </button>
                    <span className="font-semibold tabular-nums">{formatNumber(item.events)}</span>
                  </li>
                ))}
                {!data.suspicious_addresses.length ? <li className="py-6 text-center text-sm text-muted">Nothing suspicious.</li> : null}
              </ul>
            </Card>
          </div>

          <Card>
            <CardHeader
              title="Events"
              description={ip ? `Only ${ip}.` : "Newest first."}
              actions={
                ip ? (
                  <button type="button" className="text-sm font-semibold text-blue-600 hover:underline" onClick={() => setIp(null)}>
                    Every address
                  </button>
                ) : null
              }
            />
            <div className="px-4 pb-3 sm:px-6">
              <Tabs
                label="Events"
                variant="pills"
                value={kind}
                onChange={setKind}
                items={[
                  { value: "all", label: "All" },
                  { value: "missing", label: "Refused" },
                  { value: "locked", label: "Failed" },
                  { value: "passed", label: "Solved" },
                  { value: "used", label: "Signed in or up" },
                  { value: "app_exempt", label: "App" },
                ]}
              />
            </div>
            <DataTable columns={columns} rows={data.events} rowKey={row => row.id} loading={report.isFetching && !data.events.length} empty="Nothing in this period." />
          </Card>
        </>
      ) : null}
    </AdminShell>
  );
}
