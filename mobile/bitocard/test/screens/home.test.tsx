// Home: every wallet and balance on a slider (the next card peeking), and a tile for every product BitoCard sells,
// on sale in the market or not; Search lists every category before anything is typed.
import { fireEvent, screen, within } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Dimensions, StyleSheet } from 'react-native';

import Home from '@/app/(tabs)/index';
import SearchScreen from '@/app/search';

import { answers, renderScreen } from './helpers';

jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: { name: 'Ada Obi', country: 'NG', currency: 'NGN' } }) }));

const wallet = {
  object: 'customer_wallet',
  currency: 'NGN',
  balance: 1250000,
  wallets: [
    { currency: 'USD', primary: false, balance: 4200, removable: false },
    { currency: 'NGN', primary: true, balance: 1250000, removable: false },
    { currency: 'GHS', primary: false, balance: 0, removable: true },
  ],
};
const spins = { object: 'spin_rewards', enabled: false, allowance: null, rewards: { amount: 35000, currency: 'NGN', balances: [{ currency: 'NGN', amount: 35000 }], usd: '0.23', exchange_currencies: ['NGN', 'USD'] } };

beforeEach(() => {
  jest.clearAllMocks();
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
  answers({
    'GET /v1/store/wallet': wallet,
    'GET /v1/store/spins': spins,
    'GET /v1/store/account/summary': { orders: { total: 2, in_progress: 0 }, delivered_this_month: 1 },
    'GET /v1/store/account/notifications/unread-count': { unread_count: 0 },
    'GET /v1/store/promotions': { referral: null },
  });
});

test('Bitocard Gift where gifts are open: the first tile of I want to (four across), and Gift beside the greeting', async () => {
  answers({
    'GET /v1/store/wallet': wallet,
    'GET /v1/store/spins': spins,
    'GET /v1/store/account/summary': { orders: { total: 2, in_progress: 0 }, delivered_this_month: 1 },
    'GET /v1/store/account/notifications/unread-count': { unread_count: 0 },
    'GET /v1/store/promotions': { referral: null },
    'GET /v1/store/gifts/options': { object: 'gift_options', available: true, kinds: ['airtime'], visibilities: ['public'], terms_version: 'x', default_expiry_days: 7, max_expiry_days: 30 },
  });
  await renderScreen(<Home />);
  await screen.findByRole('button', { name: 'Bitocard Gift' });
  const tiles = screen.getAllByRole('button', { name: /^(Bitocard Gift|Buy airtime|Buy data|Sell airtime)$/ });
  expect(tiles.map(tile => tile.props.accessibilityLabel)).toEqual(['Bitocard Gift', 'Buy airtime', 'Buy data', 'Sell airtime']);
  await fireEvent.press(screen.getByRole('button', { name: 'Bitocard Gift' }));
  expect(router.push).toHaveBeenCalledWith('/gifts/new');
  (router.push as jest.Mock).mockClear();
  await fireEvent.press(screen.getByRole('button', { name: 'Send a Bitocard Gift' }));
  expect(router.push).toHaveBeenCalledWith('/gifts/new');
});

test('no gift tile or button where gifts are closed', async () => {
  await renderScreen(<Home />);
  expect(await screen.findByRole('button', { name: 'Buy airtime' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Send a Bitocard Gift' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Bitocard Gift' })).toBeNull();
});

test('every wallet, home currency first, then spin rewards and the cash-out card, slid one card at a time with the next peeking', async () => {
  await renderScreen(<Home />);
  expect(await screen.findByLabelText('NGN wallet balance ₦12,500.00')).toBeTruthy();
  const row = screen.getByTestId('wallet-cards');
  const titles = within(row).getAllByText(/^[A-Z]{3} wallet$|^Spin rewards$/).map(node => node.props.children);
  expect(titles).toEqual(['NGN wallet', 'USD wallet', 'GHS wallet', 'Spin rewards']);
  // The blank card with a plus ends the row: cash out to a Visa or gift card.
  expect(screen.getByLabelText('Card 1 of 5')).toBeTruthy();
  // 20 points each side, 36 of the next card showing; it snaps a card and its gap at a time.
  const width = Dimensions.get('window').width;
  expect(row.props.snapToInterval).toBe(width - 40 - 36 + 12);
  const card = screen.getByTestId('wallet-card-USD');
  expect(StyleSheet.flatten(card.props.style).width).toBe(width - 40 - 36);

  await fireEvent.press(screen.getByRole('button', { name: 'Add funds, USD wallet' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/add-funds', params: { currency: 'USD' } });
  await fireEvent.press(screen.getByRole('button', { name: 'Move to my wallet, Spin rewards' }));
  expect(router.push).toHaveBeenCalledWith('/spin');
  await fireEvent.press(within(row).getByTestId('cash-out-card'));
  expect(router.push).toHaveBeenCalledWith('/cash-out');
});

test('bills, pay-TV, software, VPN and RDP have their tiles even with nothing on sale yet', async () => {
  await renderScreen(<Home />);
  for (const [label, category] of [['Pay bills', 'bills'], ['Pay TV', 'pay_tv'], ['Software', 'software'], ['VPN', 'vpn'], ['RDP', 'rdp']] as const) {
    await fireEvent.press(await screen.findByRole('button', { name: label }));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/browse', params: { category } });
  }
  await fireEvent.press(screen.getByRole('button', { name: 'All products' }));
  expect(router.push).toHaveBeenLastCalledWith('/search');
});

test('Search lists every category to browse before anything is typed', async () => {
  await renderScreen(<SearchScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'RDP' }));
  expect(router.push).toHaveBeenLastCalledWith({ pathname: '/browse', params: { category: 'rdp' } });
  await fireEvent.press(screen.getByRole('button', { name: 'Gift cards' }));
  expect(router.push).toHaveBeenLastCalledWith({ pathname: '/gift-cards', params: { mode: 'buy' } });
});
