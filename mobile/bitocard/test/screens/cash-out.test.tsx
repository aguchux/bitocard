// Cashing out: the blank card with a plus on Home, then the wallet, the amount within what is ready, and agreeing it
// cannot be reversed before the phone approves it; each reward then shows as a card, its bounced email sent again.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';

import CashOut from '@/app/cash-out';
import RewardScreen from '@/app/cash-out/[id]';
import RewardsScreen from '@/app/rewards';
import { amountProblem, blockedReason, rewardState } from '@/lib/withdrawals';

import { answers, renderScreen } from './helpers';

jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: { id: 'c1', name: 'Ada Obi', email: 'ada@example.com', country: 'NG', currency: 'NGN', email_verified: true } }) }));
jest.mock('@/lib/biometrics', () => ({ ...jest.requireActual('@/lib/biometrics'), confirmOnPhone: jest.fn(async () => true) }));

const summary = {
  object: 'wallet_withdrawals',
  mode: 'live',
  hold_days: 15,
  tremendous_available: true,
  blocked: null,
  wallets: [
    { currency: 'NGN', balance: 5_000_000, available: 3_000_000, waiting: 500_000, minimum: 100_000, tremendous: true },
    { currency: 'USD', balance: 4_000, available: 2_500, waiting: 0, minimum: 1_000, tremendous: true },
  ],
};
const account = { object: 'wallet_payout_account', id: 'acc1', kind: 'tremendous', name: 'Tremendous', detail: 'a•••@example.com', account_name: 'ADA OBI', payouts_available_from: '2026-12-01T00:00:00Z', ready: true, created_at: '2026-11-30T00:00:00Z' };
const reward = {
  object: 'wallet_payout',
  id: 'p1',
  mode: 'live',
  status: 'paid',
  amount: 2_000,
  currency: 'USD',
  account: { kind: 'tremendous', name: 'Tremendous', detail: 'a•••@example.com' },
  failure_reason: null,
  delivery_status: 'FAILED',
  delivery_label: 'Email not delivered',
  can_resend: true,
  hidden: false,
  can_hide: true,
  cancelled_at: null,
  created_at: '2026-12-16T09:00:00Z',
  completed_at: '2026-12-16T09:01:00Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
});

test('cash out from the USD wallet: within what is ready, agreed, then sent with the PIN and opened', async () => {
  const sent: unknown[] = [];
  answers({
    'GET /v1/store/wallet/withdrawals': summary,
    'GET /v1/store/wallet/withdrawals/accounts': { object: 'list', data: [account] },
    'POST /v1/store/wallet/withdrawals/payouts': (body: unknown) => (sent.push(body), { ...reward, status: 'processing', delivery_status: null, can_resend: false }),
  });
  await renderScreen(<CashOut />);
  // US dollars are chosen first where they hold money ready.
  const usd = await screen.findByRole('radio', { name: /USD wallet, \$25\.00 ready/ });
  expect(usd.props.accessibilityState).toEqual({ checked: true });
  await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  await fireEvent.changeText(screen.getByLabelText('Amount (USD)'), '30');
  expect(screen.getByText('You can cash out up to $25.00 now.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Amount (USD)'), '20');
  await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('a•••@example.com')).toBeTruthy();
  // Not until the customer agrees it cannot be reversed.
  await fireEvent.press(screen.getByRole('button', { name: 'Cash out $20.00' }));
  expect(sent).toEqual([]);
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByRole('button', { name: 'Cash out $20.00' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith({ pathname: '/cash-out/[id]', params: { id: 'p1' } }));
  expect(sent).toEqual([{ amount: 2_000, currency: 'USD', account_id: 'acc1' }]);
});

test('blocked customers are sent to fix it first', async () => {
  answers({ 'GET /v1/store/wallet/withdrawals': { ...summary, blocked: 'customer_verification_required' }, 'GET /v1/store/wallet/withdrawals/accounts': { object: 'list', data: [] } });
  await renderScreen(<CashOut />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Start the identity check' }));
  expect(router.push).toHaveBeenCalledWith('/identity');
});

test('without a cash-out account it is set up, to the customer’s own email', async () => {
  let made = 0;
  answers({
    'GET /v1/store/wallet/withdrawals': summary,
    'GET /v1/store/wallet/withdrawals/accounts': () => ({ object: 'list', data: made ? [account] : [] }),
    'POST /v1/store/wallet/withdrawals/accounts/tremendous': () => ((made += 1), account),
  });
  await renderScreen(<CashOut />);
  expect(await screen.findByText('Rewards go to a•••@example.com')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Set up cash-out' }));
  expect(await screen.findByText('Cash out from')).toBeTruthy();
});

test('a bounced reward shows as a card and its email is sent again', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ id: 'p1' });
  answers({
    'GET /v1/store/wallet/withdrawals/payouts/p1': reward,
    'POST /v1/store/wallet/withdrawals/payouts/p1/resend': { ...reward, delivery_status: 'PENDING', delivery_label: 'Email on its way', can_resend: false },
  });
  await renderScreen(<RewardScreen />);
  expect((await screen.findAllByText('Email not delivered')).length).toBeGreaterThan(0);
  expect(screen.getByText('TREMENDOUS REWARD')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Send the email again' }));
  expect((await screen.findAllByText('Emailing')).length).toBeGreaterThan(0);
});

test('cash-outs list as cards with the blank card first', async () => {
  answers({ 'GET /v1/store/wallet/withdrawals/payouts': { object: 'list', data: [reward], hidden_count: 2 } });
  await renderScreen(<RewardsScreen />);
  expect(await screen.findByRole('button', { name: /\$20\.00 cash-out, Email not delivered/ })).toBeTruthy();
  await fireEvent.press(screen.getByTestId('cash-out-card'));
  expect(router.push).toHaveBeenCalledWith('/cash-out');
  expect(screen.getByRole('button', { name: 'Show hidden (2)' })).toBeTruthy();
});

test('reward states, amount checks and reasons', () => {
  expect(rewardState({ status: 'paid', delivery_status: 'SUCCEEDED' }).label).toBe('Sent to your email');
  expect(rewardState({ status: 'failed', delivery_status: 'CANCELED' }).label).toBe('Returned to wallet');
  expect(rewardState({ status: 'processing', delivery_status: null }).tone).toBe('warn');
  const wallet = summary.wallets[1];
  const format = (value: number) => `$${(value / 100).toFixed(2)}`;
  expect(amountProblem(500, wallet, format)).toBe('The smallest cash-out is $10.00.');
  expect(amountProblem(2_000, wallet, format)).toBeNull();
  expect(amountProblem(null, wallet, format)).toBe('Enter an amount.');
  expect(blockedReason('email_not_verified')?.href).toBe('/verify');
  expect(blockedReason(null)).toBeNull();
});
