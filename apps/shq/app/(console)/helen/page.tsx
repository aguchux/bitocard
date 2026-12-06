"use client";

import { Card, PageHeader } from "@bitocard/admin-ui";
import { HelenConversation, HelenThreads, useHelen } from "@/components/helen";
import { ShqShell } from "@/components/shq-shell";

/** Ask Helen: BitoCard's assistant, who knows this account and the API, on a full page with the person's conversations. */
export default function HelenPage() {
  const helen = useHelen();
  return (
    <ShqShell section="helen" current="/helen" crumbs={[{ label: "Helen" }]}>
      <PageHeader
        title="Ask Helen"
        description="Helen knows your account: orders, API calls and errors, webhooks, stores, disputes and tickets, and BitoCard’s API. Ask what happened, why something failed or how to do something. She shows you where to fix it and never changes anything for you."
      />
      {helen && !helen.enabled ? (
        <Card className="p-6 text-sm text-muted">Helen is not available for this account right now. For help, open a ticket to BitoCard from Support › New ticket.</Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
          <Card className="h-fit p-2">
            <HelenThreads current={helen?.threadId ?? null} onOpen={id => helen?.setThreadId(id)} />
          </Card>
          <Card className="flex h-[calc(100dvh-16rem)] min-h-[28rem] flex-col p-4">
            <HelenConversation />
          </Card>
        </div>
      )}
    </ShqShell>
  );
}
