"use client";

import { GuideWizard } from "@/components/guides";
import { ShqShell } from "@/components/shq-shell";

/** Guides › Sell through the API: the step-by-step wizard. */
export default function ApiGuidePage() {
  return (
    <ShqShell section="guides" current="/guides/api" crumbs={[{ label: "Guides", href: "/guides" }, { label: "Sell through the API" }]}>
      <GuideWizard guideKey="api" />
    </ShqShell>
  );
}
