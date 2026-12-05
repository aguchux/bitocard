"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import { Card, ErrorState, Tabs, errorMessage, Notice, PageHeader, RefreshFailed, Skeleton } from "@bitocard/admin-ui";
import { AdminShell, can, useAdmin } from "@bitocard/admin-ui/shell";
import { type Integration, useIntegrationsQuery } from "@bitocard/api-client/admin";
import { ResellerAvailability } from "@/components/reseller-availability";
import { EditDialog, IntegrationCard } from "@/components/integrations";

/** Service credentials and settings, set here instead of in the API's environment. Super admins only. */
export default function IntegrationsPage() {
  const admin = useAdmin();
  const allowed = can(admin);
  const { data, error, isFetching, refetch } = useIntegrationsQuery(undefined, { skip: !allowed });
  const [editing, setEditing] = useState<string | null>(null);
  const [section, setSection] = useState<Integration["section"] | "resellers">("platform");
  const shown = data?.data.filter(item => item.section === section) ?? [];
  const current = data?.data.find(item => item.id === editing) ?? null;
  const connected = data?.data.filter(item => item.status === "connected" && item.adapter_ready).length ?? 0;
  const live = data?.data.filter(item => item.adapter_ready).length ?? 0;

  return (
    <AdminShell section="settings" current="/settings/integrations" crumbs={[{ label: "Settings", href: "/settings" }, { label: "Integrations" }]}>
      <PageHeader
        title="Integrations"
        description="Keys and settings for the services BitoCard uses. Values set here replace the API’s environment and apply within 30 seconds, without a restart."
      />
      {!allowed ? (
        <Notice tone="amber" title="Super admins only">
          Service credentials can be viewed and changed only by a super admin.
        </Notice>
      ) : !data && error ? (
        <Card>
          <ErrorState message={errorMessage(error)} onRetry={refetch} />
        </Card>
      ) : !data ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1, 2, 3].map(index => (
            <Skeleton key={index} className="h-56 w-full" />
          ))}
        </div>
      ) : (
        <>
          {error && !isFetching ? <RefreshFailed message={errorMessage(error)} onRetry={refetch} /> : null}
          <Notice tone="blue">
            <span className="inline-flex items-center gap-2">
              <KeyRound className="size-4 shrink-0" aria-hidden />
              {`${connected} of ${live} connected. Secrets are encrypted at rest, never shown again, and every change is recorded in the activity log without its value.`}
            </span>
          </Notice>
          <Tabs
            label="Integrations"
            value={section}
            onChange={setSection}
            items={[
              { value: "platform", label: "Platform", count: data.data.filter(item => item.section === "platform").length },
              { value: "suppliers", label: "Suppliers", count: data.data.filter(item => item.section === "suppliers").length },
              { value: "resellers", label: "Reseller access", count: data.data.filter(item => item.reseller_access.enabled).length },
            ]}
          />
          {section === "resellers" ? (
            <ResellerAvailability editable={allowed} />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {shown.map(integration => (
                <IntegrationCard key={integration.id} integration={integration} editable={allowed} onEdit={() => setEditing(integration.id)} />
              ))}
            </div>
          )}
        </>
      )}
      {current ? <EditDialog key={current.id} integration={current} onClose={() => setEditing(null)} /> : null}
    </AdminShell>
  );
}
