// Virtual cards in the app: Home's slider shows the cards after the wallets and ends with Get a card (Cash out moving
// onto each wallet card); Get a card asks the holder's details, then the fee from a wallet; the card's page reveals the
// details with screen capture blocked, freezes and closes it; money goes on from a wallet at the quoted price; a
// payment is disputed from its row.
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { usePreventScreenCapture } from 'expo-screen-capture';

import Home from '@/app/(tabs)/index';
import CardScreen from '@/app/cards/[id]';
import DisputeCardPayment from '@/app/cards/dispute';
import CardsScreen from '@/app/cards/index';
import MoveCardMoney from '@/app/cards/move';
import NewCard from '@/app/cards/new';
import { confirmOnPhone } from '@/lib/biometrics';

import { answers, renderScreen } from './helpers';

jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: { id: 'c1', name: 'Ada Obi', email: 'ada@example.com', country: 'NG', currency: 'NGN', email_verified: true } }) }));
jest.mock('@/lib/biometrics', () => ({ ...jest.requireActual('@/lib/biometrics'), confirmOnPhone: jest.fn(async () => true) }));

const program = {
  object: 'card_program',
  mode: 'test',
  brand: 'visa',
  currency: 'USD',
  max_cards_per_holder: 3,
  min_load: 500,
  max_balance: 100_000,
  daily_load: 200_000,
  monthly_load: 1_000_000,
  fees: { creation: 200, funding_bps: 150, funding_min: 100, monthly: 0, unload: 0 },
};
const card = {
  object: 'card',
  id: 'card-1',
  status: 'active',
  status_reason: null,
  brand: 'visa',
  last4: '4242',
  exp_month: 3,
  exp_year: 2029,
  label: 'Netflix',
  currency: 'USD',
  balance: 2_000,
  pending: 0,
  loading: 0,
  frozen_by: null,
  can_freeze: true,
  can_unfreeze: false,
  can_reveal: true,
  can_terminate: true,
  can_fund: true,
  can_unload: true,
  can_archive: false,
  archived: false,
  created_at: '2026-12-16T09:00:00Z',
  terminated_at: null,
};
const approved = { object: 'cardholder', id: 'h1', status: 'approved', status_reason: null, can_retry: false, created_at: '2026-12-16T08:00:00Z' };
const summary = { object: 'card_summary', available: true, reason: null, reason_text: null, program, cardholder: approved, cards: [card], cards_left: 2, archived_count: 0 };
const wallet = {
  object: 'customer_wallet',
  currency: 'NGN',
  balance: 1250000,
  wallets: [
    { currency: 'NGN', primary: true, balance: 1250000, removable: false },
    { currency: 'USD', primary: false, balance: 4200, removable: false },
  ],
};
const home = {
  'GET /v1/store/wallet': wallet,
  'GET /v1/store/spins': { object: 'spin_rewards', enabled: false, allowance: null, rewards: { amount: 0, currency: 'NGN', balances: [], usd: '0', exchange_currencies: [] } },
  'GET /v1/store/account/summary': { orders: { total: 0, in_progress: 0 }, delivered_this_month: 0 },
  'GET /v1/store/account/notifications/unread-count': { unread_count: 0 },
  'GET /v1/store/promotions': { referral: null },
};

beforeEach(() => {
  jest.clearAllMocks();
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
});

test('Home: the cards after the wallets, then Get a card in place of Cash out, which moves onto each wallet', async () => {
  answers({ ...home, 'GET /v1/store/cards': summary });
  await renderScreen(<Home />);
  const row = await screen.findByTestId('wallet-cards');
  await waitFor(() => expect(within(row).getByTestId('virtual-card-card-1')).toBeTruthy());
  expect(within(row).queryByTestId('cash-out-card')).toBeNull();
  // Two wallets, one card and the blank card.
  expect(screen.getByLabelText('Card 1 of 4')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /Netflix ending 4242, \$20\.00, Active/ }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/cards/[id]', params: { id: 'card-1' } });
  await fireEvent.press(within(row).getByTestId('get-card'));
  expect(router.push).toHaveBeenCalledWith('/cards/new');
  await fireEvent.press(screen.getByRole('button', { name: 'Cash out, USD wallet' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/cash-out', params: { currency: 'USD' } });
});

test('Home keeps Cash out where cards are not offered', async () => {
  answers({ ...home, 'GET /v1/store/cards': { ...summary, available: false, reason: 'cards_not_offered', cards: [] } });
  await renderScreen(<Home />);
  const row = await screen.findByTestId('wallet-cards');
  await waitFor(() => expect(within(row).getByTestId('cash-out-card')).toBeTruthy());
  expect(screen.queryByRole('button', { name: 'Cash out, USD wallet' })).toBeNull();
});

test('Get a card: the fees, the holder’s details for the partner, then the fee from the USD wallet, and the card opened', async () => {
  let holder: unknown = null;
  const sent: unknown[] = [];
  answers({
    'GET /v1/store/cards': () => ({ ...summary, cardholder: holder, cards: [] }),
    'GET /v1/store/wallet': wallet,
    'POST /v1/store/cards/cardholder': (body: unknown) => (sent.push(body), (holder = approved)),
    'POST /v1/store/cards': (body: unknown) => {
      if ((body as { preview?: boolean }).preview) return { object: 'card_quote', fee: 200, currency: 'USD', wallet: { amount: 200, currency: 'USD' }, rate: null };
      sent.push(body);
      return { ...card, status: 'creating', last4: null };
    },
  });
  await renderScreen(<NewCard />);
  expect(await screen.findByText('1.5% (at least $1.00)')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

  // Nothing is sent before consent and the details.
  expect(screen.getByRole('button', { name: 'Send my details' }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.changeText(screen.getByLabelText('ID number'), '22233344455');
  await fireEvent.changeText(screen.getByLabelText('Home address'), '1 Marina Road');
  await fireEvent.changeText(screen.getByLabelText('Town or city'), 'Lagos');
  await fireEvent.changeText(screen.getByLabelText('Occupation'), 'Engineer');
  await fireEvent.press(screen.getByText('Self-employed'));
  await fireEvent.changeText(screen.getByLabelText('What you will use the card for'), 'Subscriptions');
  await fireEvent.changeText(screen.getByLabelText('Yearly income'), '5000000');
  await fireEvent.press(screen.getByRole('checkbox'));
  // The card partner's questions are needed too.
  expect(screen.getByRole('button', { name: 'Send my details' }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.changeText(screen.getByLabelText('Expected spending a month (US dollars)'), '200');
  await fireEvent.press(screen.getByRole('button', { name: 'Send my details' }));

  // US dollars first, the fee quoted, then made with the phone's approval.
  const usd = await screen.findByRole('radio', { name: /USD wallet/ });
  expect(usd.props.accessibilityState).toEqual({ checked: true });
  await fireEvent.press(await screen.findByRole('button', { name: 'Get my card for $2.00' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith({ pathname: '/cards/[id]', params: { id: 'card-1' } }));
  expect(sent).toEqual([
    {
      consent: true,
      id_type: 'bvn',
      id_number: '22233344455',
      date_of_birth: undefined,
      address_line1: '1 Marina Road',
      city: 'Lagos',
      state: undefined,
      occupation: 'Engineer',
      employment_status: 'self_employed',
      account_purpose: 'Subscriptions',
      annual_income: '5000000',
      expected_monthly_volume: '200',
    },
    { currency: 'USD', label: undefined, expected_amount: 200 },
  ]);
  expect(confirmOnPhone).toHaveBeenCalledWith('Get a card for $2.00');
});

test('Get a card says why not, and where to fix it', async () => {
  answers({ 'GET /v1/store/cards': { ...summary, available: false, reason: 'customer_verification_required', reason_text: 'Verify your identity before getting a card.', cards: [] } });
  await renderScreen(<NewCard />);
  expect(await screen.findByText('Verify your identity before getting a card.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Start the identity check' }));
  expect(router.push).toHaveBeenCalledWith('/identity');
});

test('the card page: details revealed after the phone’s approval with capture blocked, copied, frozen and closed', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ id: 'card-1' });
  let current: Record<string, unknown> = card;
  answers({
    'GET /v1/store/cards/card-1': () => current,
    'GET /v1/store/cards': summary,
    'GET /v1/store/cards/card-1/activity': {
      object: 'list',
      data: [{ object: 'card_transaction', id: 't1', kind: 'settlement', status: 'settled', amount: 1_299, currency: 'USD', merchant: { name: 'Netflix', country: 'US', amount: null, currency: null }, decline_reason: null, created_at: '2026-12-16T10:00:00Z' }],
    },
    'POST /v1/store/cards/card-1/reveal': { object: 'card_reveal', card_id: 'card-1', kind: 'details', number: '4242424242424242', cvv: '123', exp_month: 3, exp_year: 2029, expires_at: '2026-12-16T10:05:00Z' },
    'POST /v1/store/cards/card-1/freeze': () => (current = { ...card, status: 'frozen', frozen_by: 'you', can_freeze: false, can_unfreeze: true, can_fund: false }),
    'POST /v1/store/cards/card-1/terminate': () => (current = { ...card, status: 'terminating', can_terminate: false }),
  });
  await renderScreen(<CardScreen />);
  expect(await screen.findByLabelText('Netflix, −$12.99')).toBeTruthy();
  expect(screen.queryByText('4242 4242 4242 4242')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Show card details' }));
  expect(await screen.findByText('4242 4242 4242 4242')).toBeTruthy();
  expect(usePreventScreenCapture).toHaveBeenCalled();
  expect(confirmOnPhone).toHaveBeenCalledWith('Show your card details');
  await fireEvent.press(screen.getByRole('button', { name: 'Copy CVV' }));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('123');
  await fireEvent.press(screen.getByRole('button', { name: 'Hide details' }));
  expect(screen.queryByText('4242 4242 4242 4242')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Freeze card' }));
  expect(await screen.findByRole('button', { name: 'Unfreeze card' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'Close card' }));
  expect(screen.getByText(/\$20\.00 on it goes back to your US dollar wallet/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Yes, close the card' }));
  expect(await screen.findByText(/Your card is closing/)).toBeTruthy();
});

test('adding money: the wallet and what can go on a card, the exact price, then sent with the quoted amount', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ id: 'card-1', direction: 'fund' });
  const sent: unknown[] = [];
  answers({
    'GET /v1/store/cards/card-1': card,
    'GET /v1/store/cards': summary,
    'GET /v1/store/wallet': wallet,
    'GET /v1/store/wallet/withdrawals': { object: 'wallet_withdrawals', mode: 'test', hold_days: 15, tremendous_available: true, blocked: null, wallets: [{ currency: 'USD', balance: 4200, available: 3_000, waiting: 0, minimum: 1000, tremendous: true }] },
    'POST /v1/store/cards/card-1/fund': (body: unknown) => {
      const input = body as { preview?: boolean; currency: string };
      if (input.preview) return { object: 'card_load_quote', card_id: 'card-1', amount: 1_000, fee: 100, total: 1_100, currency: 'USD', wallet: { amount: 1_100, currency: input.currency }, rate: null };
      sent.push(body);
      return { object: 'card_load', movement: {}, card: { ...card, loading: 1_000 } };
    },
  });
  await renderScreen(<MoveCardMoney />);
  expect(await screen.findByRole('radio', { name: 'USD wallet, $30.00 can go on a card' })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Amount (USD)'), '4');
  expect(screen.getByText('The smallest load is $5.00.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Amount (USD)'), '10');
  await fireEvent.press(screen.getByRole('button', { name: 'See the price' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Add $10.00 for $11.00' }));
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  expect(sent).toEqual([{ amount: 1_000, currency: 'USD', expected_amount: 1_100 }]);
});

test('a card payment: Report a problem from its row, the reason and what happened, then the dispute opened', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ id: 'card-1' });
  const payment = { object: 'card_transaction', kind: 'authorisation', status: 'settled', amount: 1_500, currency: 'USD', merchant: { name: 'Unknown Shop', country: 'US', amount: null, currency: null }, decline_reason: null, created_at: '2026-12-16T10:00:00Z' };
  answers({
    'GET /v1/store/cards/card-1': card,
    'GET /v1/store/cards': summary,
    'GET /v1/store/cards/card-1/activity': {
      object: 'list',
      data: [
        { ...payment, id: 't1', can_dispute: true, dispute: null },
        { ...payment, id: 't2', can_dispute: false, dispute: { id: 'd2', reference: 'D-000042', status: 'filed' } },
      ],
    },
  });
  await renderScreen(<CardScreen />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Report a problem' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/cards/dispute', params: { id: 'card-1', transaction: 't1', merchant: 'Unknown Shop', amount: '1500' } });
  await fireEvent.press(screen.getByRole('link', { name: 'Disputed: with our card partner (D-000042)' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/disputes/[id]', params: { id: 'd2' } });

  (useLocalSearchParams as jest.Mock).mockReturnValue({ id: 'card-1', transaction: 't1', merchant: 'Unknown Shop', amount: '1500' });
  const sent: unknown[] = [];
  answers({
    'POST /v1/store/cards/card-1/transactions/t1/dispute': (body: unknown) => {
      sent.push(body);
      return { object: 'card_dispute', id: 'cd1', dispute_id: 'd1', status: 'filed', card_frozen: true };
    },
  });
  await renderScreen(<DisputeCardPayment />);
  expect(screen.getByText('Unknown Shop, $15.00')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open a dispute' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('radio', { name: 'I don’t recognise this payment' }));
  await fireEvent.changeText(screen.getByLabelText('What happened?'), 'I never shopped at this merchant.');
  await fireEvent.press(screen.getByRole('button', { name: 'Open a dispute' }));
  expect(await screen.findByText(/your card is frozen to keep it safe/)).toBeTruthy();
  expect(sent).toEqual([{ reason: 'unrecognised', message: 'I never shopped at this merchant.' }]);
  await fireEvent.press(screen.getByRole('button', { name: 'See the dispute' }));
  expect(router.replace).toHaveBeenCalledWith({ pathname: '/disputes/[id]', params: { id: 'd1' } });
});

test('Account > Cards: every card, Get a card while there is room, and closed cards on request', async () => {
  answers({
    'GET /v1/store/cards': { ...summary, archived_count: 1 },
    'GET /v1/store/cards?archived=true': { ...summary, cards: [card, { ...card, id: 'card-0', status: 'terminated', label: 'Old', archived: true }], archived_count: 1 },
  });
  await renderScreen(<CardsScreen />);
  expect(await screen.findByTestId('virtual-card-card-1')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('get-card'));
  expect(router.push).toHaveBeenCalledWith('/cards/new');
  await fireEvent.press(screen.getByRole('button', { name: 'Show closed cards (1)' }));
  expect(await screen.findByTestId('virtual-card-card-0')).toBeTruthy();
});
