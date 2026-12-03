import type { StoreWallet } from "@bitocard/api-client/storefront";

/** What the wallet's account-number form asks for, and Paystack's validation state, from the wallet. */
export type BankAccountNeeds = {
  needsBvn: boolean;
  needsBirthDate?: boolean;
  needsPhone?: boolean;
  /** Nigeria through Paystack: a bank account linked to the BVN, which Paystack validates the customer with first. */
  needsBank?: boolean;
  /** Paystack's validation, while it is checked or after it was refused. */
  validation?: StoreWallet["reserved_account_validation"];
};

export const bankAccountNeeds = (wallet: StoreWallet): BankAccountNeeds => ({
  needsBvn: wallet.reserved_account_needs_bvn,
  needsBirthDate: wallet.reserved_account_needs_birth_date,
  needsPhone: wallet.reserved_account_needs_phone,
  needsBank: wallet.reserved_account_needs_bank_account,
  validation: wallet.reserved_account_validation,
});
