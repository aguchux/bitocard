"use client";

import { GuideWizard } from "@/components/guides";
import { ShqShell } from "@/components/shq-shell";

/** Guides › Build your store: the step-by-step wizard. */
export default function StoreGuidePage() {
  return (
    <ShqShell section="guides" current="/guides/store" crumbs={[{ label: "Guides", href: "/guides" }, { label: "Build your store" }]}>
      <GuideWizard guideKey="store" />
    </ShqShell>
  );
}
