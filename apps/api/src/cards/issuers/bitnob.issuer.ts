import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { type BitnobClient, centsToMicro, microToCents } from './bitnob.js';
import {
  type CardholderInput,
  type CardIssuer,
  type IssuerCard,
  type IssuerCardholder,
  type IssuerCardStatus,
  IssuerError,
  type IssuerDispute,
  type IssuerMovement,
  type IssuerTransaction,
  type RevealToken,
} from './issuer.js';

/** Bitnob's card programmes BitoCard may use (prepaid only; collateral programmes draw on a pool, not loads). */
export type BitnobProgram = 'prepaid' | 'prepaid_platinum' | 'prepaid_premium';

/** ISO alpha-2 to alpha-3, for Bitnob's `country` (BitoCard's markets and the countries their people live in). */
const alpha3: Record<string, string> = {
  NG: 'NGA', GH: 'GHA', KE: 'KEN', ZA: 'ZAF', UG: 'UGA', TZ: 'TZA', RW: 'RWA', ZM: 'ZMB', MW: 'MWI', ET: 'ETH', CM: 'CMR',
  CI: 'CIV', SN: 'SEN', BJ: 'BEN', TG: 'TGO', BF: 'BFA', ML: 'MLI', NE: 'NER', EG: 'EGY', MA: 'MAR', TN: 'TUN', DZ: 'DZA',
  MZ: 'MOZ', ZW: 'ZWE', BW: 'BWA', NA: 'NAM', AO: 'AGO', CD: 'COD', CG: 'COG', GA: 'GAB', SL: 'SLE', LR: 'LBR', GM: 'GMB',
  GB: 'GBR', US: 'USA', CA: 'CAN', IE: 'IRL', FR: 'FRA', DE: 'DEU', NL: 'NLD', AE: 'ARE', IN: 'IND',
};

const bitnobIdTypes: Record<CardholderInput['idType'], string> = {
  bvn: 'bvn',
  nin: 'nin',
  passport: 'passport',
  national_id: 'national_id',
  drivers_licence: 'drivers_license',
  voters_card: 'voters_card',
};

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const dataOf = (answer: unknown) => record(record(answer).data);
const cents = (micro: unknown): bigint | null => {
  if (typeof micro !== 'string' && typeof micro !== 'number') return null;
  try {
    const value = microToCents(typeof micro === 'number' ? Math.trunc(micro) : micro.trim());
    return value < 0n ? -value : value;
  } catch {
    return null;
  }
};

/**
 * Bitnob as a card issuer (docs/BITOCARD_VIRTUAL_CARDS_PLAN.md, phase 6b), over its Business API
 * (https://www.bitnob.dev/api-reference). One instance per environment: `sandbox` serves BitoCard's test mode while
 * Bitnob's Sandbox switch is on, `live` serves live cards. Amounts are micro-dollars at Bitnob and US cents here.
 *
 * - Holders: card KYC (`POST /api/cards/kyc`), read back with `GET /api/cards/kyc/{customerId}`. Only a BVN or NIN can be
 *   used: other ID types make Bitnob send the person to its own upload page, which BitoCard never shows.
 * - Cards: `POST /api/cards` with our reference (Bitnob refuses a reused one with 409, which is unclear here, so it is
 *   read back by `GET /api/cards?reference=`); `pending` until Bitnob confirms (`virtualcard.created.completed`).
 * - Loads and unloads: `POST /api/cards/{id}/balance` with our reference, read back from the card's transactions by it.
 * - Details: only Bitnob's short-lived secure page. A full card number Bitnob returns is dropped at once and never
 *   shown, kept or logged, except Bitnob's sandbox test numbers in test mode (as BitoCard's own sandbox shows).
 * - Business cards: not offered. Bitnob's business cards need its corporate KYB and draw on a collateral pool.
 * - Disputes: Bitnob documents no dispute API, so filing is refused clearly and finance files it with Bitnob.
 */
export class BitnobCardIssuer implements CardIssuer {
  readonly code: string;

  constructor(
    private readonly client: BitnobClient,
    private readonly environment: 'live' | 'sandbox',
    private readonly program: BitnobProgram = 'prepaid',
    private readonly brand: 'visa' | 'mastercard' | null = null,
  ) {
    this.code = environment === 'sandbox' ? 'bitnob_sandbox' : 'bitnob';
  }

  async enrol(input: CardholderInput): Promise<IssuerCardholder> {
    if (input.idType !== 'bvn' && input.idType !== 'nin') throw new IssuerError('bitnob: only a BVN or NIN can be used to verify cardholders for now.', true);
    const profile = input.profile;
    if (!profile?.occupation || !profile.employmentStatus || !profile.accountPurpose || !profile.annualIncome || !profile.expectedMonthlyVolume) {
      throw new IssuerError('bitnob: your occupation, employment, what the card is for, your yearly income and expected monthly spending are needed.', true);
    }
    const country = alpha3[input.country.toUpperCase()];
    if (!country) throw new IssuerError(`bitnob: cards are not offered in ${input.country} yet.`, true);
    const phone = input.phone ? parsePhoneNumberFromString(input.phone) : undefined;
    if (!phone) throw new IssuerError('bitnob: a confirmed mobile number is needed.', true);
    const answer = await this.client.request('POST', '/api/cards/kyc', {
      terms_of_service_accepted: true,
      card_program: this.program,
      customer: {
        customer_type: 'individual',
        first_name: input.firstName.slice(0, 100),
        last_name: input.lastName.slice(0, 100),
        date_of_birth: input.dateOfBirth,
        id_type: bitnobIdTypes[input.idType],
        id_number: input.idNumber,
        email: input.email,
        dial_code: `+${phone.countryCallingCode}`,
        phone_number: phone.nationalNumber,
        ...(input.address
          ? { line1: input.address.line1, city: input.address.city, ...(input.address.state ? { state: input.address.state } : {}), ...(input.address.postalCode ? { postal_code: input.address.postalCode } : {}) }
          : {}),
        country,
      },
      occupation: profile.occupation.slice(0, 50),
      employment_status: profile.employmentStatus,
      account_purpose: profile.accountPurpose.slice(0, 100),
      annual_salary: profile.annualIncome.slice(0, 50),
      expected_monthly_volume: profile.expectedMonthlyVolume.slice(0, 50),
    });
    return this.holderOf(dataOf(answer));
  }

  async enrolBusiness(): Promise<IssuerCardholder> {
    throw new IssuerError('bitnob: business cards are not offered through this card partner yet.', true);
  }

  async cardholder(issuerCardholderId: string): Promise<IssuerCardholder> {
    const answer = await this.client.request('GET', `/api/cards/kyc/${encodeURIComponent(issuerCardholderId)}?card_program=${this.program}`);
    return this.holderOf({ customer_id: issuerCardholderId, ...dataOf(answer) });
  }

  async createCard(input: { cardholderId: string; reference: string; nameOnCard: string; amountMinor: bigint | null; blockedMccs?: string[]; declineLimit?: number }): Promise<IssuerCard> {
    // Blocked merchant categories and the decline limit are set on Bitnob's side (its own blocked list, the dashboard's
    // decline limit); BitoCard still freezes a card paid at a blocked category (CardRiskService).
    const answer = await this.client.request('POST', '/api/cards', {
      card_type: 'virtual',
      card_program: this.program,
      customer_id: input.cardholderId,
      currency: 'USD',
      reference: input.reference,
      ...(this.brand ? { card_brand: this.brand } : {}),
      ...(input.amountMinor !== null && input.amountMinor > 0n ? { amount: Number(centsToMicro(input.amountMinor)) } : {}),
    });
    return this.cardOf(record(dataOf(answer).card));
  }

  async card(issuerCardId: string): Promise<IssuerCard> {
    const answer = await this.client.request('GET', `/api/cards/${encodeURIComponent(issuerCardId)}`);
    return this.cardOf(record(dataOf(answer).card));
  }

  async findCardByReference(reference: string): Promise<IssuerCard | null> {
    const answer = await this.client.request('GET', `/api/cards?reference=${encodeURIComponent(reference)}&first=10`);
    const list = Array.isArray(dataOf(answer).cards) ? (dataOf(answer).cards as unknown[]) : [];
    const found = list.map(record).find(card => card.reference === reference);
    return found ? this.cardOf(found) : null;
  }

  fund(issuerCardId: string, amountMinor: bigint, reference: string) {
    return this.move(issuerCardId, 'fund', amountMinor, reference);
  }

  unload(issuerCardId: string, amountMinor: bigint, reference: string) {
    return this.move(issuerCardId, 'withdraw', amountMinor, reference);
  }

  async movement(issuerCardId: string, reference: string): Promise<IssuerMovement | null> {
    const answer = await this.client.request('GET', `/api/cards/${encodeURIComponent(issuerCardId)}/transactions?reference=${encodeURIComponent(reference)}&limit=20`);
    const list = Array.isArray(dataOf(answer).transactions) ? (dataOf(answer).transactions as unknown[]) : [];
    const found = list.map(record).find(item => item.reference === reference);
    return found ? movementOf(found, reference) : null;
  }

  freeze(issuerCardId: string) {
    return this.setStatus(issuerCardId, 'frozen');
  }

  unfreeze(issuerCardId: string) {
    return this.setStatus(issuerCardId, 'active');
  }

  async terminate(issuerCardId: string, reason: string): Promise<IssuerCard> {
    try {
      await this.client.request('DELETE', `/api/cards/${encodeURIComponent(issuerCardId)}`, { reason: reason.slice(0, 500) });
    } catch (error) {
      // Already closed (or closing) is not a refusal: what the card is now is the answer.
      if (!(error instanceof IssuerError) || !error.definite) throw error;
      const now = await this.card(issuerCardId);
      if (now.status !== 'terminating' && now.status !== 'terminated') throw error;
      return now;
    }
    return this.card(issuerCardId);
  }

  async reveal(issuerCardId: string): Promise<RevealToken> {
    const answer = await this.client.request('GET', `/api/cards/${encodeURIComponent(issuerCardId)}/secure`);
    const details = record(dataOf(answer).details);
    const url = text(details.secure_view_url);
    if (url && url.startsWith('https://')) {
      const expires = text(details.secure_view_expires_at);
      const at = expires ? new Date(expires) : null;
      return { kind: 'secure_view_url', url, expiresAt: at && !Number.isNaN(at.getTime()) ? at : new Date(Date.now() + 60_000) };
    }
    const number = text(details.card_number);
    const cvv = text(details.cvv);
    const month = Number(details.expiry_month);
    const year = Number(details.expiry_year);
    if (this.environment === 'sandbox' && number && cvv && month && year) return { kind: 'sandbox', number, cvv, expMonth: month, expYear: year, expiresAt: new Date(Date.now() + 60_000) };
    // Live without a secure page: whatever came back is dropped here, never shown, kept or logged.
    throw new IssuerError('bitnob: card details can only be shown through the card partner’s secure page, which this card programme does not offer.', true);
  }

  async transactions(issuerCardId: string, since: Date | null): Promise<IssuerTransaction[]> {
    const rows: Json[] = [];
    let after: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query = new URLSearchParams({ limit: '100' });
      if (since) query.set('start_date', since.toISOString());
      if (after) query.set('after', after);
      const data = dataOf(await this.client.request('GET', `/api/cards/${encodeURIComponent(issuerCardId)}/transactions?${query}`));
      rows.push(...(Array.isArray(data.transactions) ? (data.transactions as unknown[]) : []).map(record));
      const info = record(data.page_info);
      after = info.has_next_page === true ? text(info.next_cursor) : null;
      if (!after) break;
    }
    return linkParents(rows.map(row => transactionOf(row, issuerCardId)).filter((item): item is IssuerTransaction & { merchantKey: string } => item !== null));
  }

  async float(): Promise<bigint | null> {
    return this.client.usdBalance();
  }

  async fileDispute(): Promise<IssuerDispute> {
    throw new IssuerError('bitnob: disputes are filed with this card partner by BitoCard’s team, not through its API.', true);
  }

  async dispute(_issuerCardId: string, issuerDisputeId: string): Promise<IssuerDispute> {
    throw new IssuerError(`bitnob: dispute ${issuerDisputeId} cannot be read back through the card partner’s API.`, true);
  }

  private async move(issuerCardId: string, type: 'fund' | 'withdraw', amountMinor: bigint, reference: string): Promise<IssuerMovement> {
    const answer = await this.client.request('POST', `/api/cards/${encodeURIComponent(issuerCardId)}/balance`, { type, amount: Number(centsToMicro(amountMinor)), reference });
    const data = dataOf(answer);
    const transaction = record(data.transaction);
    return movementOf(Object.keys(transaction).length ? transaction : { status: data.success === true ? 'completed' : 'processing' }, reference);
  }

  private async setStatus(issuerCardId: string, status: 'frozen' | 'active'): Promise<IssuerCard> {
    try {
      const answer = await this.client.request('POST', `/api/cards/${encodeURIComponent(issuerCardId)}/status`, { status });
      const card = record(dataOf(answer).card);
      if (Object.keys(card).length) return this.cardOf(card);
    } catch (error) {
      // "Already frozen" or "already active" is a clear refusal that still leaves the card as asked.
      if (!(error instanceof IssuerError) || !error.definite) throw error;
      const now = await this.card(issuerCardId);
      if (now.status !== (status === 'frozen' ? 'frozen' : 'active')) throw error;
      return now;
    }
    return this.card(issuerCardId);
  }

  private holderOf(data: Json): IssuerCardholder {
    const id = text(data.customer_id) ?? text(data.id);
    if (!id) throw new IssuerError('bitnob: the card partner did not name the cardholder.', false);
    const normalised = text(data.normalized_status)?.toLowerCase() ?? '';
    const raw = text(data.status)?.toLowerCase() ?? '';
    const status = normalised === 'approved' || raw === 'approved' ? 'approved' : normalised === 'rejected' || raw === 'rejected' || raw === 'denied' ? 'rejected' : 'pending';
    const details = Array.isArray(data.rejection_details) ? (data.rejection_details as unknown[]).map(item => text(record(item).message)).filter(Boolean) : [];
    const reason = status === 'rejected' ? (text(data.reason) ?? (details.join(' ') || 'The identity details could not be verified.')) : null;
    return { id, status, reason: reason?.slice(0, 300) ?? null };
  }

  private cardOf(card: Json): IssuerCard {
    const id = text(card.id);
    if (!id) throw new IssuerError('bitnob: the card partner did not name the card.', false);
    return {
      id,
      reference: text(card.reference) ?? '',
      status: cardStatus(text(card.status), text(card.created_status)),
      brand: text(card.card_brand),
      last4: text(card.last_four_digit)?.slice(-4) ?? null,
      expMonth: null,
      expYear: null,
      balanceMinor: cents(card.balance_amount),
      reason: text(card.failure_reason) ?? text(card.termination_reason),
    };
  }
}

function cardStatus(status: string | null, created: string | null): IssuerCardStatus {
  switch (status?.toLowerCase()) {
    case 'active':
      return 'active';
    case 'frozen':
    case 'blocked':
      return 'frozen';
    case 'pending_termination':
      return 'terminating';
    case 'terminated':
      return 'terminated';
    case 'failed':
      return 'failed';
    default:
      return created?.toLowerCase() === 'failed' ? 'failed' : 'creating';
  }
}

function movementOf(row: Json, reference: string): IssuerMovement {
  const status = text(row.status)?.toLowerCase();
  return {
    id: text(row.id),
    reference,
    status: status === 'completed' ? 'succeeded' : status === 'failed' || status === 'declined' || status === 'reversed' ? 'failed' : 'pending',
    feeMinor: cents(row.fee_amount),
    reason: text(row.failure_reason),
  };
}

/** Bitnob's card transaction types BitoCard posts; loads, unloads and closing are movements, handled elsewhere. */
function transactionOf(row: Json, issuerCardId: string): (IssuerTransaction & { merchantKey: string }) | null {
  const id = text(row.id);
  const amount = cents(row.amount);
  if (!id || amount === null) return null;
  const type = text(row.type)?.toLowerCase() ?? '';
  const status = text(row.status)?.toLowerCase() ?? '';
  let kind: IssuerTransaction['kind'];
  let state: IssuerTransaction['status'];
  if (status === 'declined' || type === 'authorization_declined') [kind, state] = ['decline', 'declined'];
  else if (type === 'authorization' || type === 'contactless_pending' || type === 'pre_auth_approved') {
    if (status === 'failed') return null;
    [kind, state] = ['authorisation', status === 'reversed' ? 'reversed' : 'pending'];
  } else if (type === 'settlement' || type === 'contactless_settled' || type === 'cross_border_settled') [kind, state] = ['settlement', 'settled'];
  else if (type === 'reversal_settled' || type === 'reversal' || type === 'cross_border_reversal') [kind, state] = ['reversal', 'reversed'];
  else if (type === 'refund_settled') [kind, state] = ['refund', 'settled'];
  else if (type === 'fee' && (status === 'completed' || status === '')) [kind, state] = ['fee', 'settled'];
  else return null;
  if ((kind === 'settlement' || kind === 'reversal' || kind === 'refund' || kind === 'fee') && status !== 'completed' && status !== 'reversed' && status !== '') return null;
  const when = new Date(text(row.transaction_date) ?? text(row.created_at) ?? Date.now());
  const merchant = text(row.merchant_name);
  return {
    id,
    cardId: text(row.card_id) ?? issuerCardId,
    kind,
    status: state,
    amountMinor: amount,
    merchantAmountMinor: amount,
    merchantCurrency: text(row.currency)?.toUpperCase() ?? 'USD',
    merchantName: merchant,
    merchantCountry: /^[A-Za-z]{2}$/.test(text(row.merchant_country) ?? '') ? text(row.merchant_country)!.toUpperCase() : null,
    mcc: text(row.merchant_mcc),
    declineReason: kind === 'decline' ? (text(row.failure_reason) ?? text(row.description) ?? 'Declined.') : null,
    parentId: null,
    at: Number.isNaN(when.getTime()) ? new Date() : when,
    merchantKey: (merchant ?? '').toLowerCase(),
  };
}

/**
 * Bitnob does not link a settlement or reversal to its authorisation, so each is matched to the oldest earlier
 * authorisation still open at the same merchant (same amount first), as card networks pair them. Unmatched ones post
 * on their own.
 */
export function linkParents(items: Array<IssuerTransaction & { merchantKey: string }>): IssuerTransaction[] {
  const sorted = [...items].sort((a, b) => a.at.getTime() - b.at.getTime());
  const open: Array<IssuerTransaction & { merchantKey: string }> = [];
  for (const item of sorted) {
    if (item.kind === 'authorisation' && item.status === 'pending') {
      open.push(item);
      continue;
    }
    if (item.kind !== 'settlement' && item.kind !== 'reversal') continue;
    const sameMerchant = open.filter(auth => auth.merchantKey === item.merchantKey && auth.at.getTime() <= item.at.getTime());
    const match = sameMerchant.find(auth => auth.amountMinor === item.amountMinor) ?? sameMerchant[0];
    if (match) {
      item.parentId = match.id;
      open.splice(open.indexOf(match), 1);
    }
  }
  return sorted.map(item => {
    const { merchantKey, ...rest } = item;
    void merchantKey;
    return rest;
  });
}
