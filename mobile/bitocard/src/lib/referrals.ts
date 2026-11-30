/**
 * Referrals and promotions: the shapes the API answers, the share targets and the words, free of React Native so they
 * run under `node --test`.
 */

/** `GET /v1/store/promotions`: what BitoCard offers now (US cents for the welcome and referral amounts). */
export type Promotions = {
  object: 'promotions';
  welcome: { currency: 'USD'; web: number; app: number } | null;
  top_up: { percent: number; max_usd: number | null; starts_at: string | null; ends_at: string | null } | null;
  referral: { currency: 'USD'; amount: number } | null;
  countries: string[];
};

/** `GET /v1/store/account/referrals`: the customer's link, what it earns and who joined. */
export type Referrals = {
  object: 'referrals';
  code: string;
  link: string;
  share_text: string;
  enabled: boolean;
  reward: { currency: 'USD'; amount: number; text: string } | null;
  stats: { visits: number; visits_web: number; visits_app: number; joined: number; rewarded: number; earned: { currency: string; amount: number }[] };
  invited: { name: string; joined_at: string; channel: 'web' | 'app' | null; status: 'rewarded' | 'confirmed' | 'pending'; reward: { currency: string; amount: number } | null }[];
};

/** A referral code as people may type it: letters and digits, read in capitals. Null when it cannot be one. */
export function cleanReferralCode(text: string | null | undefined) {
  const code = (text ?? '').trim().toUpperCase();
  return /^[A-Z0-9]{4,16}$/.test(code) ? code : null;
}

/** The apps a link can be shared to straight away, each opening its own share page with the words filled in. */
export function shareTargets(link: string, text: string) {
  const url = encodeURIComponent(link);
  const words = encodeURIComponent(text);
  return [
    { key: 'whatsapp', label: 'WhatsApp', url: `https://wa.me/?text=${words}` },
    { key: 'facebook', label: 'Facebook', url: `https://www.facebook.com/sharer/sharer.php?u=${url}` },
    { key: 'x', label: 'X', url: `https://twitter.com/intent/tweet?text=${words}` },
    { key: 'telegram', label: 'Telegram', url: `https://t.me/share/url?url=${url}&text=${encodeURIComponent(text.replace(link, '').trim())}` },
  ];
}

/** How an invitation stands, in words. */
export const invitedStatusText = { rewarded: 'Bonus paid', confirmed: 'Joined', pending: 'Waiting for them to confirm their email' } as const;

/** Wallet activity for BitoCard's bonuses, in words (anything else keeps the API's own description). */
export function activityLabel(row: { type: string; description: string }) {
  if (row.type === 'welcome_bonus') return 'Welcome bonus';
  if (row.type === 'top_up_bonus') return row.description.startsWith('Top-up bonus') ? row.description : 'Top-up bonus';
  if (row.type === 'referral_bonus') return 'Referral bonus: a friend joined';
  return row.description;
}

/** Whether a wallet row is one of BitoCard's bonuses (shown with a gift). */
export const isBonus = (type: string) => type === 'welcome_bonus' || type === 'top_up_bonus' || type === 'referral_bonus';

/** The top-up bonus as one line for Add funds, or null when none runs. */
export function topUpBonusText(offer: Promotions['top_up'], formatUsd: (cents: number) => string, now = new Date()) {
  if (!offer) return null;
  if (offer.ends_at && new Date(offer.ends_at) <= now) return null;
  const cap = offer.max_usd ? ` (up to ${formatUsd(offer.max_usd)} a top-up)` : '';
  const until = offer.ends_at ? ` until ${new Date(offer.ends_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}` : '';
  return `Get ${offer.percent}% extra on every top-up${cap}${until}. The bonus is added to your wallet to spend in the store.`;
}

/**
 * The referral code in Play's install referrer, or null. bitocard.com's `/r/<code>` page sends Android visitors to Play
 * with `referrer=ref%3D<code>`, and Play hands that string (`ref=<code>`, beside Play's own `utm_*` for other installs)
 * to the app once it is installed, so the invitation counts even though they installed before opening the link.
 */
export function referralFromInstall(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  try {
    return cleanReferralCode(new URLSearchParams(referrer).get('ref'));
  } catch {
    return null;
  }
}
