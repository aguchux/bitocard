/**
 * Cashing out wallet money through Tremendous (`/v1/store/wallet/withdrawals`): money from top-ups and sales, once the
 * market's payout hold has passed, is emailed to the customer's own confirmed address as a Tremendous reward, where
 * they choose a Visa card, a gift card or another product. BitoCard never sees the card itself, so the app shows the
 * reward and its email, never a card number or balance.
 */
export type WithdrawalWallet = { currency: string; balance: number; available: number; waiting: number; minimum: number; tremendous: boolean };

export type WalletWithdrawals = {
  object: 'wallet_withdrawals';
  mode: 'live' | 'test';
  hold_days: number;
  tremendous_available: boolean;
  wallets: WithdrawalWallet[];
  /** Why the customer cannot withdraw yet (`email_not_verified`, `customer_verification_required`…), else null. */
  blocked: string | null;
};

export type PayoutAccount = { object: 'wallet_payout_account'; id: string; kind: 'tremendous'; name: string; detail: string; account_name: string; payouts_available_from: string; ready: boolean; created_at: string };

export type Delivery = 'SCHEDULED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELED';

export type Reward = {
  object: 'wallet_payout';
  id: string;
  mode: 'live' | 'test';
  status: 'pending' | 'processing' | 'paid' | 'failed';
  amount: number;
  currency: string;
  account: { kind: string; name: string; detail: string } | null;
  failure_reason: string | null;
  delivery_status: Delivery | null;
  delivery_label: string | null;
  can_resend: boolean;
  hidden: boolean;
  can_hide: boolean;
  cancelled_at: string | null;
  created_at: string;
  completed_at: string | null;
};

export type Tone = 'good' | 'warn' | 'bad' | 'muted';

/** Where a reward stands, in a word or two and a tone, from its status and its email together. */
export function rewardState(reward: Pick<Reward, 'status' | 'delivery_status'>): { label: string; tone: Tone } {
  if (reward.delivery_status === 'CANCELED') return { label: 'Returned to wallet', tone: 'muted' };
  if (reward.status === 'failed') return { label: 'Failed, returned', tone: 'bad' };
  if (reward.status === 'paid') {
    if (reward.delivery_status === 'FAILED') return { label: 'Email not delivered', tone: 'bad' };
    if (reward.delivery_status === 'SUCCEEDED') return { label: 'Sent to your email', tone: 'good' };
    return { label: 'Emailing', tone: 'warn' };
  }
  return { label: 'On its way', tone: 'warn' };
}

/** What happens next, for a reward's page. */
export function rewardNextStep(reward: Reward) {
  const to = reward.account?.detail ?? 'your email';
  if (reward.delivery_status === 'CANCELED') return 'The reward email could not be delivered, so it was cancelled and the money is back in your wallet.';
  if (reward.status === 'failed') return `It could not be sent: ${(reward.failure_reason ?? 'it was refused').replace(/\.+$/, '')}. The money is back in your wallet.`;
  if (reward.status === 'paid' && reward.delivery_status === 'FAILED') return `The email to ${to} bounced. Check the address can receive mail, then send it again.`;
  if (reward.status === 'paid') return `Open the Tremendous email sent to ${to} and choose how to take it: a Visa card for online payments, a gift card, or another option. The reward lives on Tremendous, not in BitoCard.`;
  return 'Tremendous is processing it. This usually takes a few minutes; it can take longer while Tremendous checks it.';
}

/** Why the customer cannot cash out yet, in words, with where to fix it. */
export function blockedReason(code: string | null): { text: string; href?: '/identity' | '/verify' } | null {
  switch (code) {
    case null:
      return null;
    case 'customer_verification_required':
      return { text: 'Pass the identity check first: rewards go only to you, in your verified name.', href: '/identity' };
    case 'email_not_verified':
      return { text: 'Confirm your email first: the reward is sent to it.', href: '/verify' };
    case 'account_frozen':
      return { text: 'Your account is on hold. Contact us through Help.' };
    default:
      return { text: 'Cashing out is not available on your account right now.' };
  }
}

/** The smallest and largest amount the customer can cash out from a wallet now (minor units). */
export function limits(wallet: WithdrawalWallet) {
  return { min: Math.max(wallet.minimum, 1), max: wallet.available };
}

/** A problem with the amount typed, or null when it can be sent. */
export function amountProblem(minor: number | null, wallet: WithdrawalWallet, format: (amount: number) => string) {
  if (minor === null || minor <= 0) return 'Enter an amount.';
  const { min, max } = limits(wallet);
  if (max < min) return `You can cash out from ${format(min)}. You have ${format(max)} ready now.`;
  if (minor < min) return `The smallest cash-out is ${format(min)}.`;
  if (minor > max) return `You can cash out up to ${format(max)} now.`;
  return null;
}
