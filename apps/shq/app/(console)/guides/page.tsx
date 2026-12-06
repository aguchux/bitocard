"use client";

import { PageHeader } from "@bitocard/admin-ui";
import { GuidesOverview } from "@/components/guides";
import { ShqShell } from "@/components/shq-shell";

/** Guides: step-by-step wizards for selling through the API or building a store on BitoCard. */
export default function GuidesPage() {
  return (
    <ShqShell section="guides" current="/guides" crumbs={[{ label: "Guides" }]}>
      <PageHeader
        title="Implementation guides"
        description="Step by step, screen by screen: everything you need to start selling. Pick the one that fits how you sell; each step ticks itself off as your account does it."
      />
      <GuidesOverview />
    </ShqShell>
  );
}
