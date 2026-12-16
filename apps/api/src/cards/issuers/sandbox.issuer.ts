import { createHash } from 'node:crypto';
import { type BusinessCardholderInput, type CardholderInput, type CardIssuer, type IssuerCard, type IssuerCardholder, IssuerError, type IssuerDispute, type IssuerMovement, type RevealToken } from './issuer.js';

/**
 * BitoCard's sandbox issuer: test mode's stand-in for every real issuer. It never touches real money or card networks
 * and keeps no state of its own: every answer is worked out from our reference (so an unclear answer read back gives
 * the same card), and a card's balance is read from BitoCard's own ledger (`balanceOf`). Outcomes are chosen by
 * magic values, like suppliers' sandbox numbers:
 *
 * - a cardholder whose last name is `Reject` is refused; `Pending` stays pending until read again;
 * - an amount (first load, fund or unload) ending in 13 cents is refused; ending in 99 cents answers unclearly, and is
 *   found to have succeeded when read back by its reference.
 *
 * Its card details are made up (`4000 0000 0000` and the card's last four), shown only in test mode.
 */
export class SandboxCardIssuer implements CardIssuer {
  readonly code = 'sandbox';

  constructor(private readonly balanceOf: (issuerCardId: string) => Promise<bigint> = async () => 0n) {}

  async enrol(input: CardholderInput): Promise<IssuerCardholder> {
    const id = `sbx_ch_${digest(input.reference, 20)}`;
    const name = input.lastName.trim().toLowerCase();
    if (name === 'reject') return { id, status: 'rejected', reason: 'Sandbox: the identity details could not be verified.' };
    if (name === 'pending') return { id, status: 'pending', reason: null };
    return { id, status: 'approved', reason: null };
  }

  /** A business named "Reject…" is refused and "Pending…" waits; any other is approved. */
  async enrolBusiness(input: BusinessCardholderInput): Promise<IssuerCardholder> {
    const id = `sbx_ch_${digest(input.reference, 20)}`;
    const name = input.businessName.trim().toLowerCase();
    if (name.startsWith('reject')) return { id, status: 'rejected', reason: 'Sandbox: the business details could not be verified.' };
    if (name.startsWith('pending')) return { id, status: 'pending', reason: null };
    return { id, status: 'approved', reason: null };
  }

  async cardholder(issuerCardholderId: string): Promise<IssuerCardholder> {
    return { id: issuerCardholderId, status: 'approved', reason: null };
  }

  async createCard(input: { cardholderId: string; reference: string; nameOnCard: string; amountMinor: bigint | null; blockedMccs?: string[]; declineLimit?: number }): Promise<IssuerCard> {
    if (input.amountMinor !== null) outcome(input.amountMinor, 'The first load');
    return this.cardFor(input.reference, 'active');
  }

  async card(issuerCardId: string): Promise<IssuerCard> {
    const reference = referenceOf(issuerCardId);
    return { ...this.cardFor(reference, 'active'), id: issuerCardId, balanceMinor: await this.balanceOf(issuerCardId) };
  }

  async findCardByReference(reference: string): Promise<IssuerCard | null> {
    return this.cardFor(reference, 'active');
  }

  async fund(_issuerCardId: string, amountMinor: bigint, reference: string): Promise<IssuerMovement> {
    outcome(amountMinor, 'Loading the card');
    return { id: `sbx_mv_${digest(reference, 16)}`, reference, status: 'succeeded', feeMinor: 0n, reason: null };
  }

  async unload(_issuerCardId: string, amountMinor: bigint, reference: string): Promise<IssuerMovement> {
    outcome(amountMinor, 'Unloading the card');
    return { id: `sbx_mv_${digest(reference, 16)}`, reference, status: 'succeeded', feeMinor: 0n, reason: null };
  }

  async movement(_issuerCardId: string, reference: string): Promise<IssuerMovement | null> {
    return { id: `sbx_mv_${digest(reference, 16)}`, reference, status: 'succeeded', feeMinor: 0n, reason: null };
  }

  async freeze(issuerCardId: string) {
    return { ...(await this.card(issuerCardId)), status: 'frozen' as const };
  }

  async unfreeze(issuerCardId: string) {
    return this.card(issuerCardId);
  }

  async terminate(issuerCardId: string) {
    return { ...(await this.card(issuerCardId)), status: 'terminated' as const, balanceMinor: 0n };
  }

  async reveal(issuerCardId: string): Promise<RevealToken> {
    const card = this.cardFor(referenceOf(issuerCardId), 'active');
    return { kind: 'sandbox', number: `400000000000${card.last4}`, cvv: '123', expMonth: card.expMonth!, expYear: card.expYear!, expiresAt: new Date(Date.now() + 60_000) };
  }

  async transactions() {
    return [];
  }

  /** Filed at once; BitoCard's sandbox has no issuer to decide it, so an admin decides it on the card's page. */
  async fileDispute(_issuerCardId: string, input: { reference: string; amountMinor: bigint }): Promise<IssuerDispute> {
    outcome(input.amountMinor, 'Filing the dispute');
    return { id: `sbx_dsp_${digest(input.reference, 16)}`, reference: input.reference, status: 'filed', feeMinor: null, reason: null };
  }

  async dispute(_issuerCardId: string, issuerDisputeId: string): Promise<IssuerDispute> {
    return { id: issuerDisputeId, reference: '', status: 'filed', feeMinor: null, reason: null };
  }

  async float() {
    return null;
  }

  private cardFor(reference: string, status: IssuerCard['status']): IssuerCard {
    const hash = digest(reference, 64);
    const digits = BigInt(`0x${hash.slice(0, 12)}`).toString().padStart(4, '0');
    return {
      id: `sbx_card_${Buffer.from(reference).toString('base64url')}`,
      reference,
      status,
      brand: 'visa',
      last4: digits.slice(-4),
      expMonth: (parseInt(hash.slice(12, 14), 16) % 12) + 1,
      expYear: new Date().getUTCFullYear() + 3,
      balanceMinor: null,
      reason: null,
    };
  }
}

const digest = (text: string, length: number) => createHash('sha256').update(text).digest('hex').slice(0, length);

/** The sandbox card's ID carries its reference, so it can be read back without any state. */
function referenceOf(issuerCardId: string) {
  if (!issuerCardId.startsWith('sbx_card_')) throw new IssuerError('Sandbox: no such card.', true, 404, 'not_found');
  return Buffer.from(issuerCardId.slice('sbx_card_'.length), 'base64url').toString('utf8');
}

/** Amounts ending in 13 cents are refused; in 99 cents, unclear. */
function outcome(amountMinor: bigint, what: string) {
  const cents = amountMinor % 100n;
  if (cents === 13n) throw new IssuerError(`Sandbox: ${what} was refused.`, true, 400, 'refused');
  if (cents === 99n) throw new IssuerError(`Sandbox: ${what} timed out.`, false, 504, 'timeout');
}
