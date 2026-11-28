import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Gift } from "lucide-react";
import { AccountScreen, accountCard } from "@/components/app/account-menu";
import { ReferralShare } from "@/components/app/referral-share";
import { customerApi } from "@/lib/customer";
import { money } from "@/lib/money";
import type { Referrals } from "@/lib/referral-links";
import { onResellerStore } from "@/lib/store";

export const metadata: Metadata = { title: "Referrals" };

const statusText = { pending: "Waiting for them to confirm their email", confirmed: "Joined", rewarded: "Joined: bonus paid" } as const;
const statusTone = { pending: "bg-slate-100 text-slate-600", confirmed: "bg-pink-50 text-brand-600", rewarded: "bg-emerald-50 text-emerald-700" } as const;

/**
 * BitoCard's referrals (bitocard.com only): what inviting earns, the customer's link and code to copy and share, how
 * their link has done (opened on the web and in the app, who joined, bonuses paid) and the people they invited.
 */
export default async function ReferralsPage() {
  if (await onResellerStore()) notFound();
  const result = await customerApi<Referrals>("GET", "/v1/store/account/referrals");
  if (!result.ok) {
    if (result.status === 404) notFound();
    return (
      <AccountScreen title="Referrals">
        <p className={`${accountCard} text-slate-600`} role="alert">
          {result.message}
        </p>
      </AccountScreen>
    );
  }
  const referrals = result.data;
  const earned = referrals.stats.earned.length ? referrals.stats.earned.map(item => money(item.amount, item.currency)).join(" + ") : money(0, "USD");
  const stats = [
    { label: "Link opened", value: String(referrals.stats.visits), note: `${referrals.stats.visits_web} on the web, ${referrals.stats.visits_app} in the app` },
    { label: "Joined", value: String(referrals.stats.joined), note: "Signed up with your link or code" },
    { label: "Bonuses paid", value: String(referrals.stats.rewarded), note: "Confirmed their email" },
    { label: "Earned", value: earned, note: "Store credit in your wallet" },
  ];
  return (
    <AccountScreen title="Referrals" lead="Invite friends to BitoCard with your link or code.">
      <section className={`${accountCard} flex items-start gap-4`}>
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-pink-50 text-brand-500">
          <Gift className="size-6" aria-hidden="true" />
        </span>
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-navy-900">{referrals.reward ? `Earn ${referrals.reward.text}` : "Share BitoCard with your friends"}</h2>
          <p className="text-sm text-slate-600">
            {referrals.reward
              ? "Your bonus is added to your US dollar wallet as soon as they confirm their email. Spend it on anything in the store; it cannot be withdrawn."
              : "There is no referral bonus right now, but your friends can still sign up with your link."}
          </p>
        </div>
      </section>

      <section className={accountCard}>
        <ReferralShare link={referrals.link} code={referrals.code} text={referrals.share_text} />
      </section>

      <section aria-label="How your link is doing" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(stat => (
          <div key={stat.label} className="rounded-3xl bg-white p-4 ring-1 ring-slate-200/70">
            <p className="text-sm text-slate-500">{stat.label}</p>
            <p className="mt-1 text-2xl font-extrabold tracking-tight text-navy-900">{stat.value}</p>
            <p className="mt-1 text-xs text-slate-500">{stat.note}</p>
          </div>
        ))}
      </section>

      <section className={accountCard}>
        <h2 className="text-lg font-bold text-navy-900">People you invited</h2>
        {referrals.invited.length ? (
          <ul className="mt-3 divide-y divide-slate-100">
            {referrals.invited.map((person, index) => (
              <li key={`${person.joined_at}-${index}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-navy-900">{person.name}</span>
                  <span className="block text-xs text-slate-500">
                    Joined {new Date(person.joined_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                    {person.channel ? ` · ${person.channel === "app" ? "in the app" : "on the web"}` : ""}
                  </span>
                </span>
                {person.reward ? <span className="text-sm font-semibold text-emerald-700">+{money(person.reward.amount, person.reward.currency)}</span> : null}
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusTone[person.status]}`}>{statusText[person.status]}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-slate-600">Nobody yet. Share your link and the people who join will show here.</p>
        )}
      </section>
    </AccountScreen>
  );
}
