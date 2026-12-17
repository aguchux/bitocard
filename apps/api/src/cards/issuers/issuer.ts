/**
 * BitoCard's own interface for card issuers (docs/BITOCARD_VIRTUAL_CARDS_PLAN.md, section 4). Each issuer's adapter
 * maps its API to these types, so adding or replacing an issuer never changes the rest of the cards module or any
 * public response. Amounts are always US cents (`bigint`); an adapter converts its issuer's units (Bitnob's are
 * micro-dollars). No type here carries a full card number or CVV: details are only ever shown through a reveal token.
 */

export type IssuerCardholderStatus = 'pending' | 'approved' | 'rejected';

export interface IssuerCardholder {
  id: string;
  status: IssuerCardholderStatus;
  /** Why the issuer refused or is still checking, in its words. */
  reason: string | null;
}

/** What an issuer needs to enrol a person. Passed straight through; never stored by BitoCard. */
export interface CardholderInput {
  /** Our reference (bc_vch_…). */
  reference: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  /** YYYY-MM-DD. */
  dateOfBirth: string;
  /** ISO 3166 alpha-2. */
  country: string;
  address: { line1: string; city: string; state: string | null; postalCode: string | null; country: string } | null;
  idType: 'bvn' | 'nin' | 'passport' | 'national_id' | 'drivers_licence' | 'voters_card';
  idNumber: string;
  /**
   * What some issuers ask about the holder's work and expected use of the card (Bitnob's card KYC requires all of it).
   * Passed straight through, never stored; an issuer that needs it refuses without it.
   */
  profile?: {
    occupation: string | null;
    employmentStatus: 'employed' | 'self_employed' | 'unemployed' | 'retired' | 'student' | null;
    accountPurpose: string | null;
    /** Whole major units of the holder's currency, as the person gave them. */
    annualIncome: string | null;
    expectedMonthlyVolume: string | null;
  };
  /**
   * The photos some issuers check themselves (Kora: a selfie, the ID's front and back, already uploaded to the issuer
   * and named by its references, and the ID image). Passed straight through, never stored.
   */
  documents?: {
    gender: 'male' | 'female';
    selfieReference: string;
    /** The photo ID (not the BVN): its type, number, issuing country and images. */
    identity: {
      type: 'nin' | 'voters_card' | 'drivers_licence' | 'passport';
      number: string;
      country: string;
      imageBase64: string;
      frontReference: string;
      backReference: string;
    };
  };
}

export interface BusinessCardholderInput {
  /** Our reference (bc_vch_…). */
  reference: string;
  businessName: string;
  registrationNumber: string | null;
  email: string;
  phone: string | null;
  /** ISO 3166 alpha-2. */
  country: string;
  address: { line1: string; city: string; state: string | null; postalCode: string | null; country: string } | null;
}

/** `terminating`: the issuer is closing it and has not yet returned its balance. */
export type IssuerCardStatus = 'creating' | 'active' | 'frozen' | 'terminating' | 'terminated' | 'failed';

export interface IssuerCard {
  id: string;
  /** Our reference, as the issuer has it. */
  reference: string;
  status: IssuerCardStatus;
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  /** What can be spent on the card now, in US cents; null when the issuer did not say. */
  balanceMinor: bigint | null;
  reason: string | null;
}

export type IssuerMovementStatus = 'pending' | 'succeeded' | 'failed';

export interface IssuerMovement {
  id: string | null;
  reference: string;
  status: IssuerMovementStatus;
  /** What the issuer charged BitoCard for it, in US cents, when it says. */
  feeMinor: bigint | null;
  reason: string | null;
}

export type IssuerTransactionKind = 'authorisation' | 'settlement' | 'reversal' | 'refund' | 'decline' | 'fee';

export interface IssuerTransaction {
  id: string;
  cardId: string;
  kind: IssuerTransactionKind;
  status: 'pending' | 'settled' | 'reversed' | 'declined';
  amountMinor: bigint;
  merchantAmountMinor: bigint | null;
  merchantCurrency: string | null;
  merchantName: string | null;
  merchantCountry: string | null;
  mcc: string | null;
  declineReason: string | null;
  /** The authorisation this settles, reverses or refunds, by the issuer's ID. */
  parentId: string | null;
  at: Date;
}

/**
 * How the holder's device is shown the card's details: the issuer's own short-lived secure page, or (BitoCard's sandbox
 * only) made-up test details. BitoCard's servers mint it and never see real details.
 */
export type RevealToken =
  | { kind: 'secure_view_url'; url: string; expiresAt: Date }
  | { kind: 'sandbox'; number: string; cvv: string; expMonth: number; expYear: number; expiresAt: Date };

/** What a verified notification names, for reading back from the issuer. Never trusted for amounts or outcomes. */
export interface IssuerNotice {
  eventType: string | null;
  eventId: string | null;
  issuerCardId: string | null;
  reference: string | null;
}

export interface CardIssuer {
  readonly code: string;
  enrol(input: CardholderInput): Promise<IssuerCardholder>;
  /**
   * Enrols a business for cards in its own name (a reseller's business cards, under the issuer's business programme):
   * its KYB-verified details, never a person's identity documents.
   */
  enrolBusiness(input: BusinessCardholderInput): Promise<IssuerCardholder>;
  cardholder(issuerCardholderId: string): Promise<IssuerCardholder>;
  /**
   * Makes a card. `blockedMccs` are merchant categories it must never pay (the programme's; the holder cannot unblock
   * them) and `declineLimit` the declines it allows before the issuer closes it, set to the most the programme allows.
   */
  createCard(input: { cardholderId: string; reference: string; nameOnCard: string; amountMinor: bigint | null; blockedMccs?: string[]; declineLimit?: number }): Promise<IssuerCard>;
  card(issuerCardId: string): Promise<IssuerCard>;
  /** An unclear create, found again by our reference; null when the issuer has no such card. */
  findCardByReference(reference: string): Promise<IssuerCard | null>;
  fund(issuerCardId: string, amountMinor: bigint, reference: string): Promise<IssuerMovement>;
  unload(issuerCardId: string, amountMinor: bigint, reference: string): Promise<IssuerMovement>;
  /** An unclear fund or unload, read back by our reference; null when the issuer has none. */
  movement(issuerCardId: string, reference: string): Promise<IssuerMovement | null>;
  freeze(issuerCardId: string): Promise<IssuerCard>;
  unfreeze(issuerCardId: string): Promise<IssuerCard>;
  terminate(issuerCardId: string, reason: string): Promise<IssuerCard>;
  reveal(issuerCardId: string): Promise<RevealToken>;
  transactions(issuerCardId: string, since: Date | null): Promise<IssuerTransaction[]>;
  /** BitoCard's own balance at the issuer (the float), in US cents; null when the issuer does not report one. */
  float(): Promise<bigint | null>;
  /** Files the holder's dispute of a transaction with the issuer, under our reference (a repeat finds the same one). */
  fileDispute(issuerCardId: string, input: { issuerTransactionId: string; reference: string; reason: CardDisputeReason; amountMinor: bigint; note: string }): Promise<IssuerDispute>;
  /** A filed dispute, read back: still filed, or decided. */
  dispute(issuerCardId: string, issuerDisputeId: string): Promise<IssuerDispute>;
}

export type CardDisputeReason = 'unrecognised' | 'not_received' | 'duplicate' | 'wrong_amount';

export interface IssuerDispute {
  id: string;
  reference: string;
  status: 'filed' | 'won' | 'lost';
  /** What the issuer charges BitoCard for the dispute, in US cents, when it says. */
  feeMinor: bigint | null;
  reason: string | null;
}

/**
 * An issuer's error. `definite` only when the issuer clearly refused (nothing happened, safe to return the money); any
 * timeout, 5xx or unreadable answer is unclear and must be read back, never retried blindly.
 */
export class IssuerError extends Error {
  constructor(
    message: string,
    readonly definite: boolean,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'IssuerError';
  }
}

/** Our references with issuers: letters, digits and underscores, so every issuer accepts them. */
export const cardReference = (prefix: 'bc_vch' | 'bc_vc' | 'bc_vcf' | 'bc_vcu' | 'bc_vcd', id: string) => `${prefix}_${id.replace(/-/g, '')}`;
