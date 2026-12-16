/**
 * Virtual cards (`/v1/store/cards`): prepaid US dollar cards from BitoCard's card partner, loaded only from money the
 * customer could withdraw and unloaded to any wallet. BitoCard never sees a full card number: the details come from
 * the partner's short-lived token on Reveal, shown on the phone with screen capture blocked.
 */
export type CardStatus = 'creating' | 'active' | 'frozen' | 'terminating' | 'terminated' | 'failed';

export type VirtualCard = {
  object: 'card';
  id: string;
  status: CardStatus;
  status_reason: string | null;
  brand: string;
  last4: string | null;
  exp_month: number | null;
  exp_year: number | null;
  label: string | null;
  currency: string;
  /** Spendable now, in US cents. */
  balance: number;
  /** Held for payments not yet settled. */
  pending: number;
  /** On its way onto the card. */
  loading: number;
  frozen_by: 'you' | 'bitocard' | null;
  can_freeze: boolean;
  can_unfreeze: boolean;
  can_reveal: boolean;
  can_terminate: boolean;
  can_fund: boolean;
  can_unload: boolean;
  can_archive: boolean;
  archived: boolean;
  created_at: string;
  terminated_at: string | null;
};

export type Cardholder = { object: 'cardholder'; id: string; status: 'pending' | 'approved' | 'rejected' | 'suspended'; status_reason: string | null; can_retry: boolean; created_at: string };

export type CardProgram = {
  object: 'card_program';
  mode: 'live' | 'test';
  brand: string;
  currency: 'USD';
  max_cards_per_holder: number;
  min_load: number;
  max_balance: number;
  daily_load: number;
  monthly_load: number;
  fees: { creation: number; funding_bps: number; funding_min: number; monthly: number; unload: number };
};

export type CardSummary = {
  object: 'card_summary';
  available: boolean;
  reason: string | null;
  reason_text: string | null;
  program: CardProgram | null;
  cardholder: Cardholder | null;
  cards: VirtualCard[];
  cards_left: number;
  archived_count: number;
};

export type CardQuote = { object: 'card_quote'; fee: number; currency: 'USD'; wallet: { amount: number; currency: string }; rate: string | null };
export type LoadQuote = { object: 'card_load_quote'; card_id: string; amount: number; fee: number; total: number; currency: 'USD'; wallet: { amount: number; currency: string }; rate: string | null };
export type UnloadQuote = { object: 'card_unload_quote'; card_id: string; amount: number; fee: number; currency: 'USD'; wallet: { amount: number; currency: string }; rate: string | null };

export type CardMovement = {
  object: 'card_movement';
  id: string;
  kind: 'fund' | 'unload' | 'termination_refund';
  status: 'pending' | 'succeeded' | 'failed';
  amount: number;
  currency: 'USD';
  fee: number;
  wallet: { amount: number; currency: string };
  failure_reason: string | null;
  created_at: string;
};

export type CardTransaction = {
  object: 'card_transaction';
  id: string;
  kind: 'authorisation' | 'settlement' | 'reversal' | 'refund' | 'fee' | 'decline';
  status: string;
  amount: number;
  currency: 'USD';
  merchant: { name: string | null; country: string | null; amount: number | null; currency: string | null };
  decline_reason: string | null;
  created_at: string;
  /** The holder's dispute of this payment, when there is one. */
  dispute?: { id: string; reference: string; status: CardDisputeStatus } | null;
  can_dispute?: boolean;
};

export type CardActivity = CardMovement | CardTransaction;

export type CardDisputeStatus = 'open' | 'filed' | 'won' | 'lost';
export type CardDisputeReason = 'unrecognised' | 'not_received' | 'duplicate' | 'wrong_amount';
export type CardDisputeResult = { object: 'card_dispute'; id: string; dispute_id: string; status: CardDisputeStatus; card_frozen: boolean };

/** Why a holder disputes a card payment. */
export const cardDisputeReasons: { value: CardDisputeReason; label: string }[] = [
  { value: 'unrecognised', label: 'I don’t recognise this payment' },
  { value: 'not_received', label: 'I didn’t get what I paid for' },
  { value: 'duplicate', label: 'I was charged twice' },
  { value: 'wrong_amount', label: 'I was charged the wrong amount' },
];

/** Where a card payment's dispute stands, in the holder's words. */
export function cardDisputeLabel(status: CardDisputeStatus) {
  return { open: 'Disputed: being sent to our card partner', filed: 'Disputed: with our card partner', won: 'Dispute won: refunded to the card', lost: 'Dispute decided: the payment stands' }[status];
}

export type CardReveal =
  | { object: 'card_reveal'; card_id: string; kind: 'secure_view_url'; url: string; expires_at: string }
  | { object: 'card_reveal'; card_id: string; kind: 'details'; number: string; cvv: string; exp_month: number; exp_year: number; expires_at: string };

export type Tone = 'good' | 'warn' | 'bad' | 'muted';

/** Cards still in use, for Home's slider: anything not closed, failed or archived. */
export const openCards = (summary: CardSummary | undefined) => (summary?.cards ?? []).filter(card => !card.archived && card.status !== 'terminated' && card.status !== 'failed');

/** Whether Home offers Get a card (the blank card with a plus) in place of Cash out. */
export const offersCards = (summary: CardSummary | undefined) => Boolean(summary && (summary.available || openCards(summary).length));

/** Where a card stands, in a word or two and a tone. */
export function cardState(card: Pick<VirtualCard, 'status' | 'frozen_by'>): { label: string; tone: Tone } {
  switch (card.status) {
    case 'creating':
      return { label: 'Being made', tone: 'warn' };
    case 'active':
      return { label: 'Active', tone: 'good' };
    case 'frozen':
      return { label: card.frozen_by === 'bitocard' ? 'Frozen by BitoCard' : 'Frozen', tone: 'warn' };
    case 'terminating':
      return { label: 'Closing', tone: 'warn' };
    case 'terminated':
      return { label: 'Closed', tone: 'muted' };
    default:
      return { label: 'Not made', tone: 'bad' };
  }
}

/** A card's name on its face: the holder's label, else its brand. */
export const cardName = (card: Pick<VirtualCard, 'label' | 'brand'>) => card.label?.trim() || `${card.brand.toUpperCase()} virtual card`;

/** MM/YY, or dashes until the partner has made the card. */
export const expiry = (card: Pick<VirtualCard, 'exp_month' | 'exp_year'>) =>
  card.exp_month && card.exp_year ? `${String(card.exp_month).padStart(2, '0')}/${String(card.exp_year % 100).padStart(2, '0')}` : '••/••';

/** A full number in fours, for the revealed view only. */
export const groupNumber = (number: string) => number.replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');

/** The funding fee on a load of `amount` US cents, as the API works it out (rounded up, never below the minimum). */
export const fundingFee = (program: CardProgram, amount: number) => Math.max(Math.ceil((amount * program.fees.funding_bps) / 10_000), program.fees.funding_min);

/** The funding fee in words: "1.5% (at least $1.00)". */
export function fundingFeeText(program: CardProgram, format: (cents: number) => string) {
  const percent = program.fees.funding_bps / 100;
  if (!program.fees.funding_bps && !program.fees.funding_min) return 'Free';
  if (!program.fees.funding_bps) return format(program.fees.funding_min);
  const share = `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0$/, '')}%`;
  return program.fees.funding_min ? `${share} (at least ${format(program.fees.funding_min)})` : share;
}

/** A problem with the amount typed for a load or unload, or null. */
export function moveProblem(cents: number | null, direction: 'fund' | 'unload', card: VirtualCard, program: CardProgram | null, format: (cents: number) => string) {
  if (cents === null || cents <= 0) return 'Enter an amount.';
  if (direction === 'unload') return cents > card.balance ? `The card holds ${format(card.balance)}.` : null;
  if (program && cents < program.min_load) return `The smallest load is ${format(program.min_load)}.`;
  if (program && card.balance + card.loading + cents > program.max_balance) return `A card can hold up to ${format(program.max_balance)}. You can add up to ${format(Math.max(0, program.max_balance - card.balance - card.loading))}.`;
  return null;
}

/** The ID documents the card partner takes in a country. */
export function idTypes(country: string | null | undefined): { key: string; label: string }[] {
  if (country === 'NG')
    return [
      { key: 'bvn', label: 'BVN' },
      { key: 'nin', label: 'NIN' },
      { key: 'passport', label: 'Passport' },
      { key: 'drivers_licence', label: "Driver's licence" },
      { key: 'voters_card', label: "Voter's card" },
    ];
  return [
    { key: 'national_id', label: 'National ID' },
    { key: 'passport', label: 'Passport' },
    { key: 'drivers_licence', label: "Driver's licence" },
  ];
}

/** Where to fix why cards are not offered, when the customer can. */
export function unavailableFix(reason: string | null): { label: string; href: '/identity' | '/verify' | '/profile' } | null {
  if (reason === 'customer_verification_required') return { label: 'Start the identity check', href: '/identity' };
  if (reason === 'email_not_verified') return { label: 'Confirm your email', href: '/verify' };
  if (reason === 'country_required') return { label: 'Choose your country', href: '/profile' };
  return null;
}

const declineReasons: Record<string, string> = {
  insufficient_funds: 'Not enough money on the card',
  card_frozen: 'The card was frozen',
  card_inactive: 'The card is not active',
  limit_exceeded: 'Over the card’s limit',
  merchant_blocked: 'This kind of shop is not allowed',
};

/** One line of the card's activity: what it was, its amount with a sign, and a note. */
export function activityLine(item: CardActivity, format: (amount: number, currency: string) => string): { title: string; amount: string; note: string | null; tone: Tone } {
  if (item.object === 'card_movement') {
    const failed = item.status === 'failed';
    const pending = item.status === 'pending';
    const note = failed ? (item.failure_reason ? `Not done: ${item.failure_reason}` : 'Not done, nothing was taken') : pending ? 'On its way' : null;
    if (item.kind === 'fund') return { title: `Added from ${item.wallet.currency} wallet`, amount: `+${format(item.amount, 'USD')}`, note, tone: failed ? 'muted' : 'good' };
    if (item.kind === 'unload') return { title: `Moved to ${item.wallet.currency} wallet`, amount: `−${format(item.amount, 'USD')}`, note, tone: failed ? 'muted' : 'warn' };
    return { title: 'Balance returned on closing', amount: `−${format(item.amount, 'USD')}`, note, tone: 'muted' };
  }
  const merchant = item.merchant.name ?? 'A payment';
  const foreign = item.merchant.amount !== null && item.merchant.currency && item.merchant.currency !== 'USD' ? format(item.merchant.amount, item.merchant.currency) : null;
  switch (item.kind) {
    case 'authorisation':
      return { title: merchant, amount: `−${format(item.amount, 'USD')}`, note: ['Pending', foreign].filter(Boolean).join(' · '), tone: 'warn' };
    case 'settlement':
      return { title: merchant, amount: `−${format(item.amount, 'USD')}`, note: foreign, tone: 'muted' };
    case 'reversal':
      return { title: merchant, amount: `+${format(item.amount, 'USD')}`, note: 'Payment released', tone: 'good' };
    case 'refund':
      return { title: merchant, amount: `+${format(item.amount, 'USD')}`, note: 'Refund', tone: 'good' };
    case 'fee':
      return { title: 'Card fee', amount: `−${format(item.amount, 'USD')}`, note: null, tone: 'muted' };
    default:
      return { title: merchant, amount: format(item.amount, 'USD'), note: `Declined: ${((item.decline_reason && declineReasons[item.decline_reason]) ?? item.decline_reason ?? 'refused').replace(/\.+$/, '')}`, tone: 'bad' };
  }
}
