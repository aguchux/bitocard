import type { Metadata } from "next";
import Link from "next/link";
import { Gift, Link2, Smartphone, Wallet } from "lucide-react";
import { currentCustomer } from "@/lib/customer";

export const metadata: Metadata = {
  title: "Send airtime as a gift",
  description: "Send airtime to anyone with a link. They enter their number and it arrives on their phone, on their own network. Unclaimed gifts come back to your wallet.",
  alternates: { canonical: "/gifts" },
  openGraph: { title: "Send airtime as a gift", description: "Send airtime to anyone with a link: they claim it with their number, on their own network." },
};

const steps = [
  { icon: Wallet, title: "Choose the airtime", body: "A network, or any network, and the amount. It is paid from your wallet." },
  { icon: Link2, title: "Share the link", body: "Send it on WhatsApp or anywhere else. Its preview shows the gift." },
  { icon: Smartphone, title: "They claim it", body: "They enter their number and the airtime arrives on their phone." },
];

/**
 * Gifts, for search engines and shoppers (indexed, unlike each gift's own page): what sending airtime as a gift is,
 * how it works, and where to start.
 */
export default async function GiftsLandingPage() {
  const customer = await currentCustomer();
  const start = customer ? "/account/gifts/new" : `/signin?next=${encodeURIComponent("/account/gifts/new")}`;
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-16">
      <section className="grid gap-6 text-center">
        <Gift className="mx-auto size-12 text-brand-500" aria-hidden="true" />
        <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">Send airtime as a gift</h1>
        <p className="mx-auto max-w-2xl text-lg text-slate-600">Send anyone airtime with just a link. They enter their number and it arrives on their phone. If nobody claims it, the money comes back to your wallet.</p>
        <div>
          <Link href={start} className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-500 px-6 font-semibold text-white hover:bg-brand-600">
            Send a gift
          </Link>
        </div>
      </section>
      <ol className="mt-12 grid gap-4 sm:grid-cols-3">
        {steps.map((step, index) => (
          <li key={step.title} className="rounded-3xl bg-white p-6 ring-1 ring-slate-200/70">
            <step.icon className="size-8 text-brand-500" aria-hidden="true" />
            <h2 className="mt-3 font-bold">
              {index + 1}. {step.title}
            </h2>
            <p className="mt-1 text-sm text-slate-600">{step.body}</p>
          </li>
        ))}
      </ol>
      <section className="mt-12 grid gap-3 rounded-3xl bg-white p-6 ring-1 ring-slate-200/70">
        <h2 className="text-xl font-bold">Good to know</h2>
        <ul className="grid list-disc gap-2 pl-5 text-slate-600">
          <li>A gift for anyone with the link needs no account to claim. Share it only with the person it is for.</li>
          <li>A private gift is claimed by someone signed in, or who creates a free account.</li>
          <li>Once claimed, a gift cannot be refunded, so check who you send it to.</li>
          <li>You choose when an unclaimed gift ends; its money then comes back to your wallet.</li>
        </ul>
      </section>
    </div>
  );
}
