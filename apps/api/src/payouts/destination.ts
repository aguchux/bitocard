/** A payout account as people read it: its kind, the bank or network, and the last four digits (Tremendous: the masked email). */
type Destination = { kind: string; bankName: string; accountNumberLast4: string };

/** Where a payout goes, after "your": `GTBank account ending 1234`, `MTN number ending 5678`, `Tremendous reward at a•••@gmail.com`. */
export function payoutDestination(account: Destination) {
  if (account.kind === 'tremendous') return `Tremendous reward at ${account.accountNumberLast4}`;
  if (account.kind === 'mobile_money') return `${account.bankName} number ending ${account.accountNumberLast4}`;
  return `${account.bankName} account ending ${account.accountNumberLast4}`;
}

/** The short form for ledger lines and reports: `GTBank ••••1234`, `Tremendous a•••@gmail.com`. */
export function payoutDestinationShort(account: Destination) {
  return account.kind === 'tremendous' ? `Tremendous ${account.accountNumberLast4}` : `${account.bankName} ••••${account.accountNumberLast4}`;
}

/** What the person does once a Tremendous payout is paid. */
export const tremendousNextStep = 'Open the email from Tremendous to choose how to take it: a Visa card, a gift card or another option it offers.';
