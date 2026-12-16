"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import { ActionDialog, Badge, Button, Card, CardHeader, errorMessage, formatDateTime, Notice } from "@bitocard/admin-ui";
import { can, useAdmin } from "@bitocard/admin-ui/shell";
import { useCardIssuerKeyQuery, useRegisterCardIssuerKeyMutation } from "@bitocard/api-client/admin";

/**
 * Orders > Virtual cards: the key Bitnob encrypts card details with. BitoCard registers only the public half and throws
 * the private half away, so a plain card number never reaches BitoCard; holders see their details on Bitnob's secure
 * page. Super admins register it (after step-up); live cards need it and a platinum or premium programme.
 */
export function CardIssuerKeyCard() {
  const admin = useAdmin();
  const { data, error, isLoading } = useCardIssuerKeyQuery();
  const [register] = useRegisterCardIssuerKeyMutation();
  const [open, setOpen] = useState(false);
  if (isLoading) return null;
  if (!data) return error ? <Notice tone="red">{errorMessage(error)}</Notice> : null;
  return (
    <Card>
      <CardHeader
        title="Card details key"
        description={`Bitnob ${data.environment === "sandbox" ? "sandbox" : "live"}, programme ${data.program}. BitoCard registers only the public half of the key and never keeps the private half, so card numbers are only ever shown on Bitnob's secure page.`}
        actions={
          can(admin, "super_admin") && data.configured ? (
            <Button size="sm" variant={data.registered ? "secondary" : "primary"} onClick={() => setOpen(true)}>
              <KeyRound className="size-4" aria-hidden /> {data.registered ? "Replace key" : "Register key"}
            </Button>
          ) : null
        }
      />
      <div className="space-y-3 p-4 pt-0 text-sm">
        <div className="flex flex-wrap gap-2">
          <Badge tone={data.registered ? "green" : "amber"}>{data.registered ? "Key registered" : "No key registered"}</Badge>
          <Badge tone={data.secure_view ? "green" : "amber"}>{data.secure_view ? "Secure page programme" : "No secure page"}</Badge>
          <Badge tone={data.ready_for_live ? "green" : "grey"}>{data.ready_for_live ? "Ready for live details" : "Not ready for live details"}</Badge>
        </div>
        {data.registered_at ? (
          <p className="text-muted">
            {`Registered ${formatDateTime(data.registered_at)}`}
            {data.fingerprint ? <span className="font-mono text-xs">{` · ${data.fingerprint.slice(0, 16)}…`}</span> : null}
          </p>
        ) : null}
        {!data.configured ? <Notice tone="amber">Set Bitnob&apos;s client ID and secret first (Settings &gt; Integrations &gt; Virtual cards).</Notice> : null}
        {data.problems.map(problem => (
          <p key={problem} className="text-amber-800">
            {problem}
          </p>
        ))}
      </div>
      <ActionDialog
        open={open}
        onClose={() => setOpen(false)}
        title={data.registered ? "Replace the card details key" : "Register the card details key"}
        description="A new key pair is made, its public half sent to Bitnob and its private half thrown away. Bitnob then sends card numbers only encrypted to a key nobody holds. The reason is kept in the activity log."
        confirmLabel={data.registered ? "Replace key" : "Register key"}
        onConfirm={async reason => {
          await register({ reason }).unwrap();
        }}
      />
    </Card>
  );
}
