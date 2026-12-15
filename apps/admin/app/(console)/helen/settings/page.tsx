"use client";

import { useState } from "react";
import { Card, CardHeader, errorMessage, KeyValue, Notice, PageHeader, Select, Skeleton, Toggle } from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import { useHelenSettingsQuery, useHelenWatchSettingsQuery, useIntegrationsQuery, useUpdateHelenWatchSettingsMutation } from "@bitocard/api-client/admin";
import { EditDialog, IntegrationCard } from "@/components/integrations";

const ruleScores = [3, 4, 5, 6, 8, 10, 12, 15, 20];
const aiScores = [50, 60, 70, 80, 90];

/**
 * Helen > Settings: everything about Helen in one place. Her watch (on or off, the rules' and her own minimum scores,
 * whether she reads accounts herself; operations change it) and her model, embeddings and extra guidance (the Helen
 * integration, super admins only, with an authenticator code as every integration).
 */
export default function HelenSettingsPage() {
  const admin = useAdmin();
  const operations = can(admin, "operations");
  const superAdmin = can(admin);
  const watch = useHelenWatchSettingsQuery();
  const helen = useHelenSettingsQuery();
  const integrations = useIntegrationsQuery(undefined, { skip: !superAdmin });
  const [update, updateState] = useUpdateHelenWatchSettingsMutation();
  const [editing, setEditing] = useState(false);
  const integration = integrations.data?.data.find(item => item.id === "helen") ?? null;
  const data = watch.data;

  return (
    <AdminShell section="helen" current="/helen/settings" crumbs={[{ label: "Helen", href: "/helen" }, { label: "Settings" }]}>
      <PageHeader title="Helen’s settings" description="How Helen watches for suspicious accounts, and the model she answers and reads accounts with." />
      {updateState.error ? <Notice tone="red">{errorMessage(updateState.error)}</Notice> : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Watch for suspicious accounts" description="Every hour, on the rules and her own reading. Accounts she finds she blocks at once and emails; admins review them on Suspicious accounts and unblock each one or mark it for deletion." />
          {!data ? (
            <Skeleton className="m-5 h-40" />
          ) : (
            <ul className="divide-y divide-line px-5 pb-3 sm:px-6">
              <li className="flex items-center justify-between gap-4 py-3">
                <div>
                  <p className="font-medium text-ink">Watch</p>
                  <p className="text-xs text-muted">Off: nothing new is found or blocked; accounts already blocked stay for review.</p>
                </div>
                <Toggle label="Helen's watch" checked={data.watch_enabled} disabled={!operations} onChange={value => void update({ watch_enabled: value })} />
              </li>
              <li className="flex items-center justify-between gap-4 py-3">
                <div>
                  <p className="font-medium text-ink">Rules’ score to block an account</p>
                  <p className="text-xs text-muted">The points of its signals (a number topped up by 3+ accounts is 3, an irregular name 2…).</p>
                </div>
                <Select aria-label="Rules’ score to block an account" className="w-24" value={data.min_score} disabled={!operations} onChange={event => void update({ min_score: Number(event.target.value) })}>
                  {[...new Set([...ruleScores, data.min_score])].sort((a, b) => a - b).map(value => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </Select>
              </li>
              <li className="flex items-center justify-between gap-4 py-3">
                <div>
                  <p className="font-medium text-ink">Helen reads accounts herself</p>
                  <p className="text-xs text-muted">{data.ai_available ? "Up to 20 an hour, the riskiest first: her score out of 100, a verdict and why." : "Set her model below first."}</p>
                </div>
                <Toggle label="Helen reads accounts herself" checked={data.ai_review} disabled={!operations} onChange={value => void update({ ai_review: value })} />
              </li>
              <li className="flex items-center justify-between gap-4 py-3">
                <div>
                  <p className="font-medium text-ink">Take fraud accounts’ money into the reserve</p>
                  <p className="text-xs text-muted">An account flagged for fraud that holds money is blocked, its money moved to the fraud reserve, and deleted at the next deletion run.</p>
                </div>
                <Toggle label="Take fraud accounts’ money into the reserve" checked={data.fraud_sweep} disabled={!operations} onChange={value => void update({ fraud_sweep: value })} />
              </li>
              <li className="flex items-center justify-between gap-4 py-3">
                <div>
                  <p className="font-medium text-ink">Helen’s score to block an account</p>
                  <p className="text-xs text-muted">Blocked when she scores it this or more, whatever the rules say.</p>
                </div>
                <Select aria-label="Helen’s score to block an account" className="w-24" value={data.ai_min_score} disabled={!operations} onChange={event => void update({ ai_min_score: Number(event.target.value) })}>
                  {[...new Set([...aiScores, data.ai_min_score])].sort((a, b) => a - b).map(value => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </Select>
              </li>
            </ul>
          )}
        </Card>

        {superAdmin && integration ? (
          <IntegrationCard integration={integration} editable={superAdmin} onEdit={() => setEditing(true)} />
        ) : (
          <Card>
            <CardHeader title="Her model" description="Set by a super admin, with an authenticator code." />
            <div className="px-5 pb-5 sm:px-6">
              {helen.data ? (
                <KeyValue
                  items={[
                    { label: "Answering", value: helen.data.enabled ? "On" : (helen.data.reason ?? "Off") },
                    { label: "Model", value: helen.data.model ?? "Not set" },
                    { label: "Embeddings", value: helen.data.embedding_model ?? "Words only" },
                  ]}
                />
              ) : (
                <Skeleton className="h-24" />
              )}
            </div>
          </Card>
        )}
      </div>
      <p className="mt-4 text-sm text-muted">
        {"Her conversations are on "}
        <AppLink href="/helen" className="font-semibold text-brand-600 hover:underline">
          Ask Helen
        </AppLink>
        {", what she reads on "}
        <AppLink href="/helen/sources" className="font-semibold text-brand-600 hover:underline">
          Her index
        </AppLink>
        {". helen.bitocard.com opens this section."}
      </p>
      {editing && integration ? <EditDialog key={integration.id} integration={integration} onClose={() => setEditing(false)} /> : null}
    </AdminShell>
  );
}
