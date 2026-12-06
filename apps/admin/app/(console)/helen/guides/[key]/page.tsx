"use client";

import { useParams } from "next/navigation";
import { Notice, PageHeader } from "@bitocard/admin-ui";
import { AdminShell } from "@bitocard/admin-ui/shell";
import { GuideEditor } from "@/components/guide-editor";

const titles = { api: "Sell through the API", store: "Build your store" } as const;

/** One implementation guide: its draft edited step by step with SHQ's preview, published or discarded. */
export default function GuidePage() {
  const { key } = useParams<{ key: string }>();
  const known = key === "api" || key === "store";
  return (
    <AdminShell section="helen" current="/helen/guides" crumbs={[{ label: "Helen", href: "/helen" }, { label: "Implementation guides", href: "/helen/guides" }, { label: known ? titles[key] : "Guide" }]}>
      <PageHeader title={known ? titles[key] : "Guide"} description="Edit the draft step by step, preview it as resellers see it in SHQ, then publish." />
      {known ? <GuideEditor guideKey={key} /> : <Notice tone="red">No such guide.</Notice>}
    </AdminShell>
  );
}
