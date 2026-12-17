import { type KoraClient, koraCents, koraDollars } from './kora.js';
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

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : typeof value === 'number' ? String(value) : null);
const dataOf = (answer: unknown) => record(record(answer).data);
const path = (reference: string) => encodeURIComponent(reference);

const koraIdentityTypes: Record<NonNullable<CardholderInput['documents']>['identity']['type'], string> = {
  nin: 'nin',
  voters_card: 'voters_card',
  drivers_licence: 'drivers_license',
  passport: 'passport',
};

/**
 * Kora (Korapay) as a card issuer, over its merchant API (https://developers.korapay.com/docs/issue-virtual-cards). One
 * instance per environment: `sandbox` (Kora's test key) for BitoCard's test mode, `live` for live cards. Kora knows a
 * card by the reference we give it, so the issuer's card ID is our own `bc_vc_…` reference.
 *
 * - Holders: `POST /api/v1/cardholders`, with Kora's own checks: a BVN (Nigeria) or national ID, a photo ID with its
 *   images, a selfie and the address. Kora's documents do not say how the selfie and ID images are uploaded to get the
 *   references it asks for, so enrolment is refused clearly until BitoCard passes them (`documents`).
 * - Cards: `POST /api/v1/cards` (pending until Kora confirms, `issuing.card_creation.success`), read with
 *   `GET /api/v1/cards/{reference}`.
 * - **Card numbers:** Kora's card read returns the full number and CVV in plain text. They are dropped the moment the
 *   answer is read (`cardOf` takes only the last four, brand, expiry and balance) and never shown, kept or logged, except
 *   Kora's sandbox numbers in test mode. Live details need Kora's secure view, which its documents do not offer.
 * - Loads and unloads: `POST /api/v1/cards/{reference}/fund|withdraw` with our reference. Kora documents no read-back
 *   by reference: an unclear one is looked for in the card's events and otherwise stays waiting for Kora's
 *   notification or an admin, never sent again.
 * - Spending: Kora documents no card transactions list, so spending arrives only by its notifications (to be read
 *   back once Kora offers a lookup).
 * - Float: Kora documents no issuing balance API (`null`: the float is followed from finance's records).
 * - Business cards and disputes: not offered through Kora.
 */
export class KoraCardIssuer implements CardIssuer {
  readonly code: string;

  constructor(
    private readonly client: KoraClient,
    private readonly environment: 'live' | 'sandbox',
    private readonly brand: 'visa' | 'mastercard' = 'mastercard',
  ) {
    this.code = environment === 'sandbox' ? 'kora_sandbox' : 'kora';
  }

  async enrol(input: CardholderInput): Promise<IssuerCardholder> {
    const country = input.country.toUpperCase();
    const countryIdentity = country === 'NG' ? (input.idType === 'bvn' ? 'bvn' : null) : input.idType === 'national_id' ? 'national_id' : null;
    if (!countryIdentity) throw new IssuerError(country === 'NG' ? 'kora: a BVN is needed to verify Nigerian cardholders.' : 'kora: a national ID number is needed to verify cardholders.', true);
    if (!input.address?.line1 || !input.address.city || !input.address.state || !input.address.postalCode) {
      throw new IssuerError('kora: the full address is needed, with its street, city, state and postal code.', true);
    }
    const documents = input.documents;
    if (!documents) throw new IssuerError('kora: a selfie and photos of your ID are needed to verify cardholders with this card partner.', true);
    const answer = await this.client.request('POST', '/api/v1/cardholders', {
      reference: input.reference,
      first_name: input.firstName.slice(0, 100),
      last_name: input.lastName.slice(0, 100),
      email: input.email,
      ...(input.phone ? { phone: input.phone } : {}),
      gender: documents.gender,
      selfie_reference: documents.selfieReference,
      date_of_birth: input.dateOfBirth,
      address: {
        street: input.address.line1,
        city: input.address.city,
        state: input.address.state,
        country: input.address.country.toUpperCase(),
        zip_code: input.address.postalCode,
      },
      country_identity: { type: countryIdentity, number: input.idNumber, country },
      identity: {
        type: koraIdentityTypes[documents.identity.type],
        number: documents.identity.number,
        image: documents.identity.imageBase64,
        id_front_reference: documents.identity.frontReference,
        id_back_reference: documents.identity.backReference,
        country: documents.identity.country.toUpperCase(),
      },
    });
    return holderOf({ reference: input.reference, ...dataOf(answer) });
  }

  async enrolBusiness(): Promise<IssuerCardholder> {
    throw new IssuerError('kora: business cards are not offered through this card partner yet.', true);
  }

  async cardholder(issuerCardholderId: string): Promise<IssuerCardholder> {
    const answer = await this.client.request('GET', `/api/v1/cardholders/${path(issuerCardholderId)}`);
    return holderOf({ reference: issuerCardholderId, ...dataOf(answer) });
  }

  async createCard(input: { cardholderId: string; reference: string; nameOnCard: string; amountMinor: bigint | null; blockedMccs?: string[]; declineLimit?: number }): Promise<IssuerCard> {
    // Kora takes no blocked categories or decline limit through its API; BitoCard still freezes a card paid at a
    // blocked category (CardRiskService).
    const answer = await this.client.request('POST', '/api/v1/cards', {
      currency: 'USD',
      amount: input.amountMinor !== null && input.amountMinor > 0n ? koraDollars(input.amountMinor) : 0,
      card_holder_reference: input.cardholderId,
      reference: input.reference,
      type: 'virtual',
      brand: this.brand,
    });
    return this.cardOf({ reference: input.reference, ...dataOf(answer) });
  }

  async card(issuerCardId: string): Promise<IssuerCard> {
    const answer = await this.client.request('GET', `/api/v1/cards/${path(issuerCardId)}`);
    return this.cardOf(dataOf(answer));
  }

  async findCardByReference(reference: string): Promise<IssuerCard | null> {
    try {
      return await this.card(reference);
    } catch (error) {
      if (error instanceof IssuerError && error.status === 404) return null;
      throw error;
    }
  }

  fund(issuerCardId: string, amountMinor: bigint, reference: string) {
    return this.move(issuerCardId, 'fund', amountMinor, reference);
  }

  unload(issuerCardId: string, amountMinor: bigint, reference: string) {
    return this.move(issuerCardId, 'withdraw', amountMinor, reference);
  }

  /**
   * Kora documents no lookup of a load by reference. Its card events list one entry per load or unload; one naming our
   * reference settles it. Found nowhere it stays waiting (null) for Kora's notification, never assumed failed.
   */
  async movement(issuerCardId: string, reference: string): Promise<IssuerMovement | null> {
    for (let page = 1; page <= 5; page += 1) {
      const data = dataOf(await this.client.request('GET', `/api/i/cards/${path(issuerCardId)}/events?page=${page}&limit=50`));
      const rows = (Array.isArray(data.data) ? data.data : []).map(record);
      const found = rows.find(row => text(row.reference) === reference);
      if (found) {
        const reason = text(found.reason);
        return { id: null, reference, status: /fail|declin|revers/i.test(`${text(found.event) ?? ''} ${reason ?? ''}`) ? 'failed' : 'succeeded', feeMinor: null, reason };
      }
      const paging = record(data.paging);
      const pages = typeof paging.total_items === 'number' && typeof paging.page_size === 'number' && paging.page_size > 0 ? Math.ceil(paging.total_items / paging.page_size) : 1;
      if (page >= pages || !rows.length) break;
    }
    return null;
  }

  freeze(issuerCardId: string) {
    return this.setStatus(issuerCardId, 'suspend');
  }

  unfreeze(issuerCardId: string) {
    return this.setStatus(issuerCardId, 'activate');
  }

  async terminate(issuerCardId: string, reason: string): Promise<IssuerCard> {
    try {
      await this.client.request('PATCH', `/api/v1/cards/${path(issuerCardId)}/terminate`, { reason: reason.slice(0, 500), initiator: 'BitoCard' });
    } catch (error) {
      // Already closed is not a refusal: what the card is now is the answer.
      if (!(error instanceof IssuerError) || !error.definite) throw error;
      const now = await this.card(issuerCardId);
      if (now.status !== 'terminated') throw error;
      return now;
    }
    return this.card(issuerCardId);
  }

  async reveal(issuerCardId: string): Promise<RevealToken> {
    if (this.environment !== 'sandbox') {
      throw new IssuerError('kora: card details can only be shown through the card partner’s secure page, which it does not offer yet.', true);
    }
    // Kora's sandbox numbers are test numbers, shown as BitoCard's own sandbox shows made-up ones.
    const card = dataOf(await this.client.request('GET', `/api/v1/cards/${path(issuerCardId)}`));
    const number = text(card.pan)?.replace(/\s+/g, '') ?? null;
    const cvv = text(card.cvv);
    const month = Number(card.expiry_month);
    const year = Number(card.expiry_year);
    if (!number || !cvv || !month || !year) throw new IssuerError('kora: the card partner did not return the test card’s details.', false);
    return { kind: 'sandbox', number, cvv, expMonth: month, expYear: year < 100 ? 2000 + year : year, expiresAt: new Date(Date.now() + 60_000) };
  }

  /** Kora documents no card transactions list: spending is posted from its notifications once they can be read back. */
  async transactions(): Promise<IssuerTransaction[]> {
    return [];
  }

  async float(): Promise<bigint | null> {
    return null;
  }

  async fileDispute(): Promise<IssuerDispute> {
    throw new IssuerError('kora: disputes are filed with this card partner by BitoCard’s team, not through its API.', true);
  }

  async dispute(_issuerCardId: string, issuerDisputeId: string): Promise<IssuerDispute> {
    throw new IssuerError(`kora: dispute ${issuerDisputeId} cannot be read back through the card partner’s API.`, true);
  }

  private async move(issuerCardId: string, kind: 'fund' | 'withdraw', amountMinor: bigint, reference: string): Promise<IssuerMovement> {
    const answer = await this.client.request('POST', `/api/v1/cards/${path(issuerCardId)}/${kind}`, {
      reference,
      amount: koraDollars(amountMinor),
      description: kind === 'fund' ? 'BitoCard card load' : 'BitoCard card unload',
    });
    return movementOf(dataOf(answer), reference);
  }

  private async setStatus(issuerCardId: string, action: 'suspend' | 'activate'): Promise<IssuerCard> {
    const wanted: IssuerCardStatus = action === 'suspend' ? 'frozen' : 'active';
    try {
      await this.client.request('PATCH', `/api/i/cards/${path(issuerCardId)}/status`, { action, reason: action === 'suspend' ? 'Frozen on BitoCard' : 'Unfrozen on BitoCard' });
    } catch (error) {
      // "Already suspended" or "already active" is a clear refusal that still leaves the card as asked.
      if (!(error instanceof IssuerError) || !error.definite) throw error;
      const now = await this.card(issuerCardId);
      if (now.status !== wanted) throw error;
      return now;
    }
    return this.card(issuerCardId);
  }

  /** Only what BitoCard may hold: the card number and CVV in Kora's answer are never read here. */
  private cardOf(card: Json): IssuerCard {
    const reference = text(card.reference);
    if (!reference) throw new IssuerError('kora: the card partner did not name the card.', false);
    const month = Number(card.expiry_month);
    const year = Number(card.expiry_year);
    return {
      id: reference,
      reference,
      status: cardStatus(text(card.status)),
      brand: text(card.brand)?.toLowerCase() ?? null,
      last4: text(card.last_four)?.slice(-4) ?? null,
      expMonth: Number.isInteger(month) && month >= 1 && month <= 12 ? month : null,
      expYear: Number.isInteger(year) && year > 0 ? (year < 100 ? 2000 + year : year) : null,
      balanceMinor: koraCents(card.balance),
      reason: text(card.reason) ?? text(card.failure_reason),
    };
  }
}

export function cardStatus(status: string | null): IssuerCardStatus {
  switch (status?.toLowerCase()) {
    case 'active':
      return 'active';
    case 'suspended':
    case 'deactivated':
      return 'frozen';
    case 'terminated':
    case 'expired':
      return 'terminated';
    case 'failed':
      return 'failed';
    default:
      return 'creating';
  }
}

function holderOf(data: Json): IssuerCardholder {
  const id = text(data.reference) ?? text(data.id);
  if (!id) throw new IssuerError('kora: the card partner did not name the cardholder.', false);
  const raw = text(data.status)?.toLowerCase() ?? '';
  const status = raw === 'active' || raw === 'approved' || raw === 'verified' || raw === 'success' ? 'approved' : raw === 'rejected' || raw === 'failed' || raw === 'declined' ? 'rejected' : 'pending';
  return { id, status, reason: status === 'rejected' ? (text(data.reason) ?? 'The identity details could not be verified.').slice(0, 300) : null };
}

function movementOf(data: Json, reference: string): IssuerMovement {
  const status = text(data.status)?.toLowerCase();
  return {
    id: text(data.transaction_reference),
    reference,
    status: status === 'success' || status === 'successful' || status === 'completed' ? 'succeeded' : status === 'failed' || status === 'declined' || status === 'reversed' ? 'failed' : 'pending',
    feeMinor: koraCents(data.fee),
    reason: text(data.reason) ?? text(data.message),
  };
}
